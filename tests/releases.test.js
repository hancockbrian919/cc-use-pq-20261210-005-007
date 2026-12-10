import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLedger } from '../book/ledger.js';
import { certificate, changes, decisionAt, seal } from '../book/releases.js';
import { evidence } from '../book/evidence.js';
import { fixtureRow, seed, stamp } from '../lot/fixtures.js';

const id = 'P-021';
const clock = () => new Date(stamp);
const sign = (reg, expected, outcome, key, note = '核查后签发') =>
  reg.perform('sign', id, key, { expected, outcome, inspector: '纪工', note });
const retest = { instrument: 'gauge', value: 981, at: '2026-12-05T10:00:00.000Z',
  replaces: 7, reason: '重新核验\u0020仪器' };

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), 'pilot-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'ledger.db');
}

test('原始隔离结论不随复测而变，新结论和原凭据能比对', t => {
  const reg = openLedger(':memory:', clock);
  t.after(() => reg.close());
  seed(reg);
  assert.equal(reg.get(id).revision, 9);
  assert.throws(() => sign(reg, 9, 'release', 'permit-001'), { code: 'blocked', status: 422 });
  const hold = sign(reg, 9, 'hold', 'hold-0001');
  const old = decisionAt(reg.get(id), 1);
  const original = certificate(old);
  assert.equal(reg.get(id).revision, 9);
  assert.throws(() => sign(reg, 9, 'hold', 'hold-0002'), { code: 'signed', status: 409 });
  const corrected = reg.perform('reading', id, 'retest-v1', fixtureRow('T3', 'thickness', retest));
  assert.equal(corrected.result.id, 10);
  assert.throws(() => sign(reg, 9, 'release', 'permit-001'), { code: 'stale', status: 409 });
  const permit = sign(reg, 10, 'release', 'permit-001');
  assert.equal(hold.result.number, 1);
  assert.equal(permit.result.number, 2);
  assert.equal(permit.result.evaluation.coverage.complete, 3);
  assert.equal(permit.result.readings.length, 10);
  assert.equal(certificate(decisionAt(reg.get(id), 1)), original);
  assert.match(original, /P-021,1,hold,T3,B,thickness,7,1004,expired/);
  assert.match(certificate(permit.result), /P-021,2,release,T3,B,thickness,10,981,gauge/);
  const compared = changes(old, permit.result);
  assert.equal(compared.outcomeChanged, true);
  assert.equal(compared.observations.length, 1);
  assert.equal(compared.observations[0].prior.status, 'uncalibrated');
  assert.equal(compared.observations[0].current.status, 'pass');
  assert.throws(() => changes(permit.result, old), { code: 'order' });
  assert.throws(() => decisionAt(reg.get(id), 3), { code: 'decision', status: 404 });
});

test('同一读数在两份历史签发中的裁决状态和可追索证据有区别', t => {
  const reg = openLedger(':memory:', clock);
  t.after(() => reg.close());
  seed(reg);
  const first = sign(reg, 9, 'hold', 'old-release').result;
  reg.perform('reading', id, 'quality-retest', fixtureRow('T3', 'thickness', retest));
  const second = sign(reg, 10, 'release', 'new-release').result;
  const old = evidence(first, 7);
  const changed = evidence(second, 7);
  const replacement = evidence(second, 10);
  assert.equal(old.applied, true);
  assert.equal(old.finding, 'uncalibrated');
  assert.equal(old.replacement, null);
  assert.equal(changed.applied, false);
  assert.equal(changed.entry.valid, false);
  assert.equal(changed.replacement.id, 10);
  assert.equal(replacement.prior.id, 7);
  assert.equal(replacement.applied, true);
  assert.equal(replacement.finding, 'pass');
  assert.equal(replacement.digest, second.digest);
  assert.throws(() => evidence(first, 10), { code: 'reading', status: 404 });
});

test('同一正式办理号跨进程重启时重放，竞争签发只产生一次', async t => {
  const path = await temporary(t);
  const a = openLedger(path, clock);
  const b = openLedger(path, clock);
  seed(a);
  const saved = sign(a, 9, 'hold', 'first-hold');
  assert.equal(b.get(id).decisions.length, 1);
  assert.throws(() => sign(b, 9, 'hold', 'second-hold'), { code: 'signed' });
  b.perform('reading', id, 'fixed-7-row', fixtureRow('T3', 'thickness', retest));
  const signed = sign(b, 10, 'release', 'confirmed-release');
  assert.equal(sign(a, 9, 'hold', 'first-hold').replayed, true);
  assert.throws(() => sign(a, 10, 'release', 'first-hold'), { code: 'request', status: 409 });
  a.close();
  b.close();
  const reopened = openLedger(path, clock);
  try {
    assert.deepEqual(sign(reopened, 10, 'release', 'confirmed-release'), { ...signed, replayed: true });
    assert.deepEqual(sign(reopened, 9, 'hold', 'first-hold'), { ...saved, replayed: true });
    assert.equal(reopened.get(id).decisions.length, 2);
    assert.equal(reopened.get(id).revision, 10);
    assert.equal(reopened.get('P-022').revision, 6);
  } finally {
    reopened.close();
  }
});

test('账册启动时能区分结论内容变化及已签发原始记录偏移', async t => {
  const path = await temporary(t);
  const ledger = openLedger(path, clock);
  seed(ledger);
  sign(ledger, 9, 'hold', 'proof-hold');
  const good = ledger.get(id);
  ledger.close();
  const raw = new DatabaseSync(path);
  const save = row => raw.prepare('UPDATE batch_file SET contents=? WHERE id=?').run(JSON.stringify(row), id);
  const changed = structuredClone(good);
  changed.decisions[0].inspector = '外部改写';
  save(changed);
  assert.throws(() => openLedger(path, clock), /证据校验值不一致/);
  const nonmatching = structuredClone(good);
  nonmatching.readings[0].value = 1100;
  save(nonmatching);
  assert.throws(() => openLedger(path, clock), /原始检测证据/);
  save(good);
  raw.close();
  const repaired = openLedger(path, clock);
  try {
    assert.deepEqual(repaired.get(id), good);
  } finally {
    repaired.close();
  }
});

test('冻结签发能导出空证据隔离，CSV 对控制内容保持正确引用', t => {
  const reg = openLedger(':memory:', clock);
  t.after(() => reg.close());
  const first = sign(reg, 0, 'hold', 'empty-hold', '=签发,"初检"').result;
  const text = certificate(first);
  assert.match(text, /P-021,1,hold,/);
  assert.match(text, /"'=签发,""初检"""/);
  assert.equal(text.split('\r\n').length, 3);
  const { digest, ...payload } = first;
  assert.equal(seal(payload), digest);
  assert.throws(() => sign(reg, 0, 'wrong', 'bad-outcome'), { code: 'outcome' });
  assert.equal(reg.get(id).decisions.length, 1);
});
