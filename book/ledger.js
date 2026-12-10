import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { lot } from '../lot/catalog.js';
import { applySheet } from '../qualification/sheet.js';
import { capture } from '../qualification/readings.js';
import { requireTruth, token } from '../qualification/values.js';
import { cert, seal, sign } from './releases.js';
import { checkObject, captureReworkReading, createRework, registerCorrection,
  registerReplacement, signRework, verifyReworks } from './rework.js';

const operations = {
  reading: capture, import: applySheet, sign,
  'rework-create': createRework, 'rework-check': checkObject,
  'rework-reading': captureReworkReading, 'rework-replace': registerReplacement,
  correction: registerCorrection, 'rework-sign': signRework,
};
const schema = `
CREATE TABLE IF NOT EXISTS batch_file (
  id TEXT PRIMARY KEY, version INTEGER NOT NULL, contents TEXT NOT NULL CHECK(json_valid(contents))
) STRICT;
CREATE TABLE IF NOT EXISTS request (
  key TEXT PRIMARY KEY, signature TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload))
) STRICT;
`;

function blank(id) {
  return { id, revision: 0, readings: [], decisions: [], reworks: [], corrections: [] };
}

function normalize(file) {
  file.reworks ??= [];
  file.corrections ??= [];
  return file;
}

function verify(row) {
  const file = normalize(JSON.parse(row.contents));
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
      seal(decision.readings.slice(0, decision.evidenceRevision)) === seal(file.readings.slice(0, decision.evidenceRevision)),
    'storage', '签发记录没有对应的原始检测证据', 500);
  }
  verifyReworks(file);
  return file;
}

export function openLedger(filename, clock = () => new Date()) {
  if (filename !== ':memory:') mkdirSync(dirname(resolve(filename)), { recursive: true });
  const db = new DatabaseSync(filename);
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    requireTruth([0, 1].includes(version), 'storage', '账册版本不受支持', 500);
    db.exec('BEGIN IMMEDIATE;' + schema + 'PRAGMA user_version=1; COMMIT;');
    requireTruth(db.prepare('PRAGMA quick_check').get().quick_check === 'ok', 'storage', '账册完整性验证失败', 500);
    for (const row of db.prepare('SELECT * FROM batch_file').iterate()) {
      requireTruth(lot(row.id), 'storage', '账册中有未登记批次', 500);
      verify(row);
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
  const now = () => clock().toISOString();

  function get(id) {
    requireTruth(lot(id), 'batch', '批次不存在', 404);
    const row = lookup.get(id);
    return row ? normalize(JSON.parse(row.contents)) : blank(id);
  }

  function perform(action, id, request, input) {
    const info = lot(id);
    requireTruth(info, 'batch', '批次不存在', 404);
    requireTruth(Object.hasOwn(operations, action), 'action', '试验办件不存在', 404);
    requireTruth(input && typeof input === 'object' && !Array.isArray(input), 'input', '需要对象请求');
    token(request, '办理号');
    const signature = seal({ action, id, input });
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = replay.get(request);
      if (old) {
        requireTruth(old.signature === signature, 'request', '同一办理号不能提交其他操作', 409);
        db.exec('COMMIT');
        return { ...JSON.parse(old.payload), replayed: true };
      }
      const file = get(id);
      const result = operations[action](info, file, input, now());
      file.revision = file.readings.length;
      const response = { revision: file.revision, result, replayed: false };
      save.run(id, file.revision, JSON.stringify(file));
      remember.run(request, signature, JSON.stringify(response));
      db.exec('COMMIT');
      return response;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return { get, perform, now, close: () => db.close() };
}
