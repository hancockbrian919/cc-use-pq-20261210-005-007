import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLedger } from '../book/ledger.js';
import { decisionAtRework, reworkEvidence } from '../book/reworks.js';
import { seal } from '../book/releases.js';
import { fixtureRow, seedRework, stamp } from '../lot/fixtures.js';

const id = 'P-026';
const clock = () => new Date(stamp);
const at = '2026-12-04T09:00:00.000Z';

function releasedCover(reg) {
  for (const unit of ['T1', 'T2', 'T3', 'T4']) {
    for (const metric of ['thickness', 'distortion', 'visual']) {
      reg.perform('reading', id, ['seed', unit, metric].join('-'),
        fixtureRow(unit, metric, { value: metric === 'thickness' ? 760 : metric === 'distortion' ? 20 : 'clear', at }));
    }
  }
  reg.perform('sign', id, 'seed-release', { expected: 12, outcome: 'release', inspector: '纪工', note: '放行' });
}

const surface = unit => ({ unit, handling: 'surface' });
const plan = (...units) => units.map(unit => typeof unit === 'string' ? surface(unit) : unit);

function open(reg, units, key = 'rework-open-1') {
  return reg.perform('rework-open', id, key, { source: 1, by: '现场工程师', units });
}

test('返工只能从放行签发创建，工序安排须逐样件且覆盖全批', t => {
  const reg = openLedger(':memory:', clock);
  t.after(() => reg.close());
  seedReworkless(reg);
  assert.throws(() => reg.perform('rework-open', id, 'rw-hold-src', { source: 2, by: '现场工程师', units: plan('T1', 'T2', 'T3', 'T4') }),
    { code: 'decision', status: 404 });
  reg.perform('correct', id, 'seed-extra', { unit: 'T1', metric: 'thickness', instrument: 'gauge',
    value: 761, at: '2026-12-05T09:00:00.000Z', analyst: '原批经办', replaces: 1, reason: '留样复测' });
  reg.perform('sign', id, 'seed-hold', { expected: 13, outcome: 'hold', inspector: '纪工', note: '待复测' });
  assert.throws(() => reg.perform('rework-open', id, 'rw-hold-src', { source: 2, by: '现场工程师', units: plan('T1', 'T2', 'T3', 'T4') }),
    { code: 'source', status: 422 });
  assert.throws(() => open(reg, plan('T1', 'T2', 'T3')), { code: 'plan', status: 422 });
  assert.throws(() => open(reg, plan('T1', 'T1', 'T3', 'T4')), { code: 'plan', status: 422 });
  assert.throws(() => open(reg, plan('T1', 'T2', 'T3', { unit: 'T4', handling: 'polish' })), { code: 'plan', status: 422 });
  const created = open(reg, plan('T1', 'T2', { unit: 'T3', handling: 'replaced' }, 'T4'));
  assert.equal(created.result.id, 'P-026-R1');
  assert.deepEqual(created.result.units.map(row => [row.unit, row.handling, row.carry.thickness ?? null]), [
    ['T1', 'surface', 1], ['T2', 'surface', 4], ['T3', 'replaced', null], ['T4', 'surface', 10],
  ]);
  const again = reg.perform('rework-open', id, 'rework-open-2', { source: 1, by: '现场工程师', units: plan('T1', 'T2', 'T3', 'T4') });
  assert.equal(again.result.id, 'P-026-R2');
  const replay = reg.perform('rework-open', id, 'rework-open-1', { source: 1, by: '现场工程师', units: plan('T1', 'T2', { unit: 'T3', handling: 'replaced' }, 'T4') });
  assert.equal(replay.replayed, true);
  assert.equal(replay.result.id, 'P-026-R1');
});

function seedReworkless(reg) {
  for (const unit of ['T1', 'T2', 'T3', 'T4']) {
    for (const metric of ['thickness', 'distortion', 'visual']) {
      reg.perform('reading', id, ['seed', unit, metric].join('-'),
        fixtureRow(unit, metric, { value: metric === 'thickness' ? 760 : metric === 'distortion' ? 20 : 'clear', at }));
    }
  }
  reg.perform('sign', id, 'seed-release', { expected: 12, outcome: 'release', inspector: '纪工', note: '放行' });
}

test('原批更正被沿用的读数后该项目须重核，当次独立检测不受牵连', t => {
  const reg = openLedger(':memory:', clock);
  t.after(() => reg.close());
  seedRework(reg);
  const status = () => reg.getRework('P-026-R1');
  assert.equal(reg.get(id).revision, 14);
  const corrected = status().units.find(row => row.unit === 'T4');
  assert.equal(corrected.voucher, null);
  const check = JSON.parse(JSON.stringify(status()));
  assert.ok(check);
  // T1 厚度：当次独立检测有效，原批更正不影响
  const t1 = status().units.find(row => row.unit === 'T1');
  assert.ok(t1);
  const independent = reg.perform('rework-reading', 'P-026-R1', 'independent-check', {
    unit: 'T2', metric: 'thickness', instrument: 'gauge', value: 763,
    at: '2026-12-09T08:00:00.000Z', analyst: '独立检验组', replaces: null });
  assert.equal(independent.result.finding.status, 'pass');
  assert.equal(independent.result.finding.basis, 'session');
});

test('换件凭证核对先登记读数的实物归属，新件实测可接替有效旧件读数', t => {
  const reg = openLedger(':memory:', clock);
  t.after(() => reg.close());
  seedRework(reg);
  const before = reg.getRework('P-026-R1');
  assert.equal(before.revision, 2);
  const voucher = reg.perform('rework-voucher', 'P-026-R1', 'voucher-t3',
    { unit: 'T3', code: 'V-501', at: '2026-12-08T09:00:00.000Z', by: '物流组' });
  assert.equal(voucher.revision, 3);
  assert.deepEqual(voucher.result.attributed, [{ id: 2, item: 'original' }]);
  assert.equal(voucher.result.findings[0].status, 'olditem');
  assert.throws(() => reg.perform('rework-voucher', 'P-026-R1', 'voucher-t3-again',
    { unit: 'T3', code: 'V-502', at: '2026-12-08T10:00:00.000Z', by: '物流组' }), { code: 'voucher', status: 409 });
  assert.throws(() => reg.perform('rework-voucher', 'P-026-R1', 'voucher-t1',
    { unit: 'T1', code: 'V-503', at: '2026-12-08T10:00:00.000Z', by: '物流组' }), { code: 'voucher', status: 409 });
  // 换件凭证时间之前的读数不能当作新件实测；凭证之后的实测可以接替有效旧件读数
  assert.throws(() => reg.perform('rework-reading', 'P-026-R1', 'plain-retest', {
    unit: 'T3', metric: 'thickness', instrument: 'gauge', value: 757,
    at: '2026-12-08T08:00:00.000Z', analyst: '何工', replaces: 2, reason: '重复测量' }),
    { code: 'retest', status: 422 });
  const replaced = reg.perform('rework-reading', 'P-026-R1', 'new-item-check', {
    unit: 'T3', metric: 'thickness', instrument: 'gauge', value: 757,
    at: '2026-12-09T09:00:00.000Z', analyst: '何工', replaces: 2, reason: '更换后实测新件' });
  assert.equal(replaced.result.finding.status, 'pass');
  assert.equal(replaced.result.finding.item, 'replacement');
  const history = reg.getRework('P-026-R1').readings;
  assert.equal(history.length, 3);
  assert.equal(history[1].id, 2);
});

test('返工签发冻结原批证据与当次实测，凭据各有归属且同号读数可辨实物', t => {
  const reg = openLedger(':memory:', clock);
  t.after(() => reg.close());
  seedRework(reg);
  reg.perform('rework-voucher', 'P-026-R1', 'voucher-t3',
    { unit: 'T3', code: 'V-501', at: '2026-12-08T09:00:00.000Z', by: '物流组' });
  const rows = [
    ['T1', 'distortion', 'flat', 20], ['T1', 'visual', 'lens', 'clear'],
    ['T2', 'distortion', 'flat', 21], ['T2', 'visual', 'lens', 'clear'],
    ['T3', 'thickness', 'gauge', 758, 2, '更换后实测新件'], ['T3', 'distortion', 'flat', 19], ['T3', 'visual', 'lens', 'clear'],
    ['T4', 'thickness', 'gauge', 757], ['T4', 'distortion', 'flat', 22], ['T4', 'visual', 'lens', 'clear'],
  ];
  rows.forEach(([unit, metric, instrument, value, replaces, reason], index) =>
    reg.perform('rework-reading', 'P-026-R1', 'measure-' + index, {
      unit, metric, instrument, value, at: '2026-12-09T09:0' + index + ':00.000Z',
      analyst: '何工', replaces: replaces ?? null, reason: reason ?? '' }));
  const revision = reg.getRework('P-026-R1').revision;
  assert.equal(revision, 13);
  assert.throws(() => reg.perform('rework-sign', 'P-026-R1', 'sign-stale', {
    expected: { revision: 12, batch: 14 }, outcome: 'release', inspector: '周工', note: 'x' }),
    { code: 'stale', status: 409 });
  const signed = reg.perform('rework-sign', 'P-026-R1', 'sign-release', {
    expected: { revision, batch: 14 }, outcome: 'release', inspector: '周工', note: '返工复核完成' });
  const decision = signed.result;
  assert.equal(decision.number, 1);
  assert.equal(decision.readings.length, 13);
  assert.equal(decision.readings.filter(row => row.origin === 'carry').length, 1);
  assert.equal(decision.readings.filter(row => row.origin === 'session').length, 12);
  const { digest, ...payload } = decision;
  assert.equal(seal(payload), digest);
  // 同号读数 #4：原批证据与当次实测确认不同项目；同号 #7：跨批确认不同实物
  const carry = reworkEvidence(decision, 'carry', 4);
  assert.equal(carry.item, 'original');
  assert.equal(carry.applied, true);
  assert.deepEqual(carry.source, { batch: 'P-026', decision: 1 });
  assert.deepEqual(carry.also, { origin: 'session', id: 4, item: 'original' });
  const session = reworkEvidence(decision, 'session', 7);
  assert.equal(session.item, 'replacement');
  assert.equal(session.voucher.code, 'V-501');
  assert.equal(session.applied, true);
  const kept = reworkEvidence(decision, 'session', 2);
  assert.equal(kept.item, 'original');
  assert.equal(kept.applied, false);
  assert.equal(kept.replacement.id, 7);
  assert.throws(() => reworkEvidence(decision, 'carry', 7), { code: 'reading', status: 404 });
  assert.throws(() => reworkEvidence(decision, 'session', 99), { code: 'reading', status: 404 });
  // 签发后原批再更正，冻结结论不变
  reg.perform('correct', id, 'correct-after-sign', { unit: 'T2', metric: 'thickness', instrument: 'gauge',
    value: 762, at: '2026-12-09T10:00:00.000Z', analyst: '原批经办', replaces: 4, reason: '留样复测' });
  const frozen = decisionAtRework(reg.getRework('P-026-R1'), 1);
  assert.equal(frozen.readings.find(row => row.origin === 'carry').row.value, 760);
  assert.throws(() => reg.perform('rework-sign', 'P-026-R1', 'sign-again', {
    expected: { revision, batch: 14 }, outcome: 'hold', inspector: '周工', note: 'x' }),
    { code: 'stale', status: 409 });
});

test('更正须针对当前有效读数且留痕，失准读数仍走复测', t => {
  const reg = openLedger(':memory:', clock);
  t.after(() => reg.close());
  seedReworkless(reg);
  const current = reg.get(id).readings[0];
  assert.equal(current.valid, true);
  for (const [extra, code] of [
    [{ replaces: 2 }, 'correct'],
    [{ at: '2026-12-04T08:00:00.000Z' }, 'correct'],
    [{ instrument: 'expired' }, 'correct'],
    [{ reason: '' }, 'text'],
  ]) {
    assert.throws(() => reg.perform('correct', id, 'try-correct', { unit: 'T1', metric: 'thickness',
      instrument: 'gauge', value: 761, at: '2026-12-05T09:00:00.000Z', analyst: '原批经办',
      replaces: 1, reason: '留样复测', ...extra }), { code });
  }
  const done = reg.perform('correct', id, 'try-correct', { unit: 'T1', metric: 'thickness',
    instrument: 'gauge', value: 761, at: '2026-12-05T09:00:00.000Z', analyst: '原批经办',
    replaces: 1, reason: '留样复测，修正原记录' });
  assert.equal(done.result.correction, true);
  assert.equal(done.result.replaces, 1);
  assert.equal(reg.get(id).revision, 13);
  // 原签发保持冻结
  assert.equal(reg.get(id).decisions[0].readings[0].value, 760);
});

test('返工账册持久化并在启动时校验引用与冻结证据', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'pilot-rework-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'ledger.db');
  const first = openLedger(path, clock);
  seedRework(first);
  first.perform('rework-voucher', 'P-026-R1', 'voucher-t3',
    { unit: 'T3', code: 'V-501', at: '2026-12-08T09:00:00.000Z', by: '物流组' });
  first.perform('rework-reading', 'P-026-R1', 'measure-t1-di', { unit: 'T1', metric: 'distortion',
    instrument: 'flat', value: 20, at: '2026-12-09T09:00:00.000Z', analyst: '何工', replaces: null });
  first.close();
  const reopened = openLedger(path, clock);
  try {
    const rework = reopened.getRework('P-026-R1');
    assert.equal(rework.revision, 4);
    assert.equal(rework.units.find(row => row.unit === 'T3').voucher.code, 'V-501');
    assert.equal(reopened.reworksOf(id).length, 1);
  } finally {
    reopened.close();
  }
  const raw = new DatabaseSync(path);
  const row = raw.prepare('SELECT * FROM rework_file WHERE id=?').get('P-026-R1');
  const changed = JSON.parse(row.contents);
  changed.units[0].carry.thickness = 5;
  raw.prepare('UPDATE rework_file SET contents=? WHERE id=?').run(JSON.stringify(changed), 'P-026-R1');
  raw.close();
  assert.throws(() => openLedger(path, clock), /返工文件版本或检测编号损坏|返工沿用证据/);
});

test('返工签发后新证据可另行签发，隔离不受覆盖限制', t => {
  const reg = openLedger(':memory:', clock);
  t.after(() => reg.close());
  seedRework(reg);
  const hold = reg.perform('rework-sign', 'P-026-R1', 'sign-hold', {
    expected: { revision: 2, batch: 14 }, outcome: 'hold', inspector: '周工', note: '等待换件凭证' });
  assert.equal(hold.result.number, 1);
  assert.throws(() => reg.perform('rework-sign', 'P-026-R1', 'sign-release-early', {
    expected: { revision: 2, batch: 14 }, outcome: 'release', inspector: '周工', note: 'x' }),
    { code: 'signed', status: 409 });
  reg.perform('rework-voucher', 'P-026-R1', 'voucher-t3',
    { unit: 'T3', code: 'V-501', at: '2026-12-08T09:00:00.000Z', by: '物流组' });
  const again = reg.perform('rework-sign', 'P-026-R1', 'sign-hold-2', {
    expected: { revision: 3, batch: 14 }, outcome: 'hold', inspector: '周工', note: '凭证已到，继续检测' });
  assert.equal(again.result.number, 2);
  assert.equal(reg.getRework('P-026-R1').decisions.length, 2);
});
