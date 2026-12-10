import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { lot } from '../lot/catalog.js';
import { applySheet } from '../qualification/sheet.js';
import { capture, correct } from '../qualification/readings.js';
import { requireTruth, token } from '../qualification/values.js';
import { cert, seal, sign } from './releases.js';
import { openRework, reworkOperations, verifyRework } from './reworks.js';

const operations = { reading: capture, correct, import: applySheet, sign };
const schema = `
CREATE TABLE IF NOT EXISTS batch_file (
  id TEXT PRIMARY KEY, version INTEGER NOT NULL, contents TEXT NOT NULL CHECK(json_valid(contents))
) STRICT;
CREATE TABLE IF NOT EXISTS request (
  key TEXT PRIMARY KEY, signature TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload))
) STRICT;
CREATE TABLE IF NOT EXISTS rework_file (
  id TEXT PRIMARY KEY, batch TEXT NOT NULL, version INTEGER NOT NULL,
  contents TEXT NOT NULL CHECK(json_valid(contents))
) STRICT;
`;

function blank(id) {
  return { id, revision: 0, readings: [], decisions: [] };
}

function verify(row) {
  const file = JSON.parse(row.contents);
  requireTruth(row.id === file.id && row.version === file.revision && Array.isArray(file.readings) &&
    Array.isArray(file.decisions) && file.revision === file.readings.length &&
    file.readings.every((r, index) => r.id === index + 1),
  'storage', '批次文件版本或检测编号损坏', 500);
  for (const [index, decision] of file.decisions.entries()) {
    cert(decision);
    requireTruth(decision.batch === file.id && decision.number === index + 1 &&
      decision.evidenceRevision === decision.readings.length &&
      decision.evidenceRevision <= file.revision &&
      (!index || file.decisions[index - 1].evidenceRevision < decision.evidenceRevision) &&
      seal(decision.readings) === seal(file.readings.slice(0, decision.evidenceRevision)),
    'storage', '签发记录没有对应的原始检测证据', 500);
  }
  return file;
}

export function openLedger(filename, clock = () => new Date()) {
  if (filename !== ':memory:') mkdirSync(dirname(resolve(filename)), { recursive: true });
  const db = new DatabaseSync(filename);
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    requireTruth([0, 1, 2].includes(version), 'storage', '账册版本不受支持', 500);
    db.exec('BEGIN IMMEDIATE;' + schema + 'PRAGMA user_version=2; COMMIT;');
    requireTruth(db.prepare('PRAGMA quick_check').get().quick_check === 'ok', 'storage', '账册完整性验证失败', 500);
    for (const row of db.prepare('SELECT * FROM batch_file').iterate()) {
      requireTruth(lot(row.id), 'storage', '账册中有未登记批次', 500);
      verify(row);
    }
    for (const row of db.prepare('SELECT * FROM rework_file').iterate()) {
      const batch = db.prepare('SELECT * FROM batch_file WHERE id=?').get(row.batch);
      requireTruth(batch, 'storage', '返工关联未登记批次', 500);
      verifyRework(row, JSON.parse(batch.contents));
    }
  } catch (error) {
    db.close();
    throw error;
  }
  const lookup = db.prepare('SELECT * FROM batch_file WHERE id=?');
  const replay = db.prepare('SELECT * FROM request WHERE key=?');
  const save = db.prepare(`
    INSERT INTO batch_file(id,version,contents) VALUES(?,?,?)
    ON CONFLICT(id) DO UPDATE SET version=excluded.version,contents=excluded.contents
  `);
  const remember = db.prepare('INSERT INTO request(key,signature,payload) VALUES(?,?,?)');
  const reworkLookup = db.prepare('SELECT * FROM rework_file WHERE id=?');
  const reworkCount = db.prepare('SELECT COUNT(*) AS total FROM rework_file WHERE batch=?');
  const reworkList = db.prepare('SELECT * FROM rework_file WHERE batch=? ORDER BY id');
  const saveRework = db.prepare(`
    INSERT INTO rework_file(id,batch,version,contents) VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET version=excluded.version,contents=excluded.contents
  `);
  const now = () => clock().toISOString();

  function get(id) {
    requireTruth(lot(id), 'batch', '批次不存在', 404);
    const row = lookup.get(id);
    return row ? JSON.parse(row.contents) : blank(id);
  }

  function getRework(id) {
    const row = reworkLookup.get(id);
    requireTruth(row, 'rework', '返工不存在', 404);
    return JSON.parse(row.contents);
  }

  function reworksOf(id) {
    requireTruth(lot(id), 'batch', '批次不存在', 404);
    return [...reworkList.iterate(id)].map(row => JSON.parse(row.contents));
  }

  function batchApply(action, id, input) {
    const info = lot(id);
    requireTruth(info, 'batch', '批次不存在', 404);
    const file = get(id);
    const result = operations[action](info, file, input, now());
    file.revision = file.readings.length;
    save.run(id, file.revision, JSON.stringify(file));
    return { revision: file.revision, result };
  }

  function reworkApply(action, id, input) {
    if (action === 'rework-open') {
      const info = lot(id);
      requireTruth(info, 'batch', '批次不存在', 404);
      const rework = openRework(reworkCount.get(id).total, info, get(id), input, now());
      saveRework.run(rework.id, id, rework.revision, JSON.stringify(rework));
      return { revision: rework.revision,
        result: { id: rework.id, batch: id, source: rework.source, units: rework.units } };
    }
    const rework = getRework(id);
    const info = lot(rework.batch);
    const result = reworkOperations[action]({ info, rework, batchFile: get(rework.batch) }, input, now());
    saveRework.run(rework.id, rework.batch, rework.revision, JSON.stringify(rework));
    return { revision: rework.revision, result };
  }

  function perform(action, id, request, input) {
    requireTruth(input && typeof input === 'object' && !Array.isArray(input), 'input', '需要对象请求');
    token(request, '办理号');
    const isRework = action === 'rework-open' || Object.hasOwn(reworkOperations, action);
    requireTruth(isRework || Object.hasOwn(operations, action), 'action', '试验办件不存在', 404);
    const signature = seal({ action, id, input });
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = replay.get(request);
      if (old) {
        requireTruth(old.signature === signature, 'request', '同一办理号不能提交其他操作', 409);
        db.exec('COMMIT');
        return { ...JSON.parse(old.payload), replayed: true };
      }
      const applied = isRework ? reworkApply(action, id, input) : batchApply(action, id, input);
      const response = { revision: applied.revision, result: applied.result, replayed: false };
      remember.run(request, signature, JSON.stringify(response));
      db.exec('COMMIT');
      return response;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return { get, getRework, reworksOf, perform, now, close: () => db.close() };
}
