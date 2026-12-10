import assert from 'node:assert/strict';
import test from 'node:test';
import { details, lot, overview, sampleBox } from '../lot/catalog.js';
import { fixtureRow, stamp } from '../lot/fixtures.js';
import { capture, currentReadings, readHistory } from '../qualification/readings.js';
import { distribution, qualify } from '../qualification/judge.js';
import { applySheet, parseSheet, previewSheet } from '../qualification/sheet.js';
import { date, hashable, str, token } from '../qualification/values.js';

const id = 'P-021';
const inspection = lot(id);
const header = ['unit', 'metric', 'instrument', 'at', 'value', 'analyst', 'replaces', 'reason'].join('\t');
const time = '2026-12-05T12:00:00.000Z';
const fresh = () => ({ id, revision: 0, readings: [], decisions: [] });

function check(file, unit, metric, extra, info = inspection) {
  const row = capture(info, file, fixtureRow(unit, metric, extra), stamp);
  file.revision++;
  return row;
}

function complete(file, unit, extra = {}, info = inspection) {
  return ['thickness', 'distortion', 'visual'].map(metric =>
    check(file, unit, metric, extra[metric], info));
}

function sheet(...rows) {
  return [header, ...rows.map(row => row.join('\t'))].join('\r\n') + '\r\n';
}

test('目录过滤可独立分页，检查规则按产品和箱归属读取', () => {
  assert.equal(details(id).title, '轻型装配支架');
  assert.equal(details('missing'), null);
  assert.equal(sampleBox('T2'), 'A');
  assert.equal(sampleBox('T4'), 'B');
  const cards = overview('', '', 1, 2, raw => ({ observed: raw.id === 'P-022' }));
  assert.equal(cards.total, 8);
  assert.deepEqual(cards.rows.map(row => row.id), ['P-022', 'P-023']);
  assert.equal(cards.rows[0].observed, true);
  const filtered = overview('北侧加工组', '甲线', 0, 20, () => ({}));
  assert.equal(filtered.total, 2);
  assert.ok(filtered.rows.every(row => row.team === '北侧加工组' && row.line === '甲线'));
  assert.equal(overview(' p-021 ', '', 0, 4, () => ({})).rows[0].id, id);
  assert.equal(overview('p-021', '丙线', 0, 4, () => ({})).total, 0);
});

test('ISO UTC、Unicode 原始说明和请求键拒绝不合规输入', () => {
  assert.throws(() => date('2026-02-29T10:00:00.000Z'), { code: 'time' });
  assert.throws(() => date('2026-12-05T12:00:00Z'), { code: 'time' });
  assert.equal(date(time), Date.parse(time));
  assert.equal(str('  e\u0301 ', 12, '说明'), 'é');
  assert.throws(() => str('\r复核', 7, '说明'), { code: 'text' });
  assert.throws(() => token('short', '办理号'), { code: 'token' });
  assert.equal(token('lower-H33', '办理号'), 'lower-H33');
  assert.deepEqual(hashable({ w: [{ c: 1, b: 2 }], a: 1 }), { a: 1, w: [{ b: 2, c: 1 }] });
});

test('检测值以样件、指标、设备和合法采集时间为共同边界', () => {
  const file = fresh();
  for (const [raw, code] of [
    [fixtureRow('T5', 'thickness'), 'unit'],
    [{ ...fixtureRow('T1', 'thickness'), metric: 'wear' }, 'metric'],
    [fixtureRow('T1', 'thickness', { instrument: 'flat' }), 'instrument'],
    [fixtureRow('T1', 'thickness', { value: 1000.5 }), 'number'],
    [fixtureRow('T1', 'distortion', { value: -1 }), 'number'],
    [fixtureRow('T1', 'visual', { value: 'good' }), 'value'],
    [fixtureRow('T1', 'thickness', { at: '2026-11-30T20:00:00.000Z' }), 'time'],
    [fixtureRow('T1', 'thickness', { at: '2026-12-10T09:00:01.000Z' }), 'time'],
  ]) {
    assert.throws(() => capture(inspection, file, raw, stamp), { code });
    assert.deepEqual(file.readings, []);
  }
  const boundary = check(file, 'T1', 'thickness', { value: 980 });
  assert.equal(boundary.box, 'A');
  assert.equal(boundary.id, 1);
  assert.equal(boundary.recordedAt, stamp);
  assert.equal(qualify(inspection, file).units[0].findings[0].status, 'pass');
  assert.equal(readHistory(inspection, file, 'T1', 'visual').length, 0);
  assert.throws(() => readHistory(inspection, file, 'T9'), { code: 'unit', status: 404 });
});

test('复测只有同指标、同样件、更新有效设备且有复测依据时才接替', () => {
  const file = fresh();
  const bad = check(file, 'T3', 'thickness', { instrument: 'expired' });
  assert.equal(bad.valid, false);
  const correct = { at: time, replaces: bad.id, reason: '过期仪器复核' };
  for (const [extra, code] of [
    [{ replaces: 20 }, 'retest'],
    [{ at: bad.at }, 'retest'],
    [{ instrument: 'expired' }, 'retest'],
    [{ reason: '' }, 'text'],
  ]) {
    assert.throws(() => check(file, 'T3', 'thickness', { ...correct, ...extra }), { code });
    assert.equal(file.revision, 1);
  }
  assert.throws(() => check(file, 'T2', 'thickness', correct), { code: 'retest' });
  assert.throws(() => check(file, 'T3', 'distortion', correct), { code: 'retest' });
  const clean = check(file, 'T3', 'thickness', correct);
  assert.equal(clean.valid, true);
  assert.equal(clean.replaces, bad.id);
  assert.equal(clean.reason, correct.reason);
  assert.deepEqual(readHistory(inspection, file, 'T3', 'thickness'), [bad, clean]);
  assert.equal(currentReadings(file).get('T3:thickness').id, clean.id);
  assert.throws(() => check(file, 'T3', 'thickness', { ...correct, replaces: clean.id }), { code: 'retest', status: 422 });
});

test('放行核对要求每箱和整批覆盖，换产品会改变可发布结果', () => {
  const file = fresh();
  assert.equal(qualify(inspection, file).state, 'incomplete');
  complete(file, 'T1');
  complete(file, 'T2');
  const half = qualify(inspection, file);
  assert.deepEqual(half.coverage.counts, { A: 2, B: 0 });
  assert.deepEqual(half.coverage.missingBoxes, ['B']);
  assert.equal(half.coverage.complete, 2);
  assert.equal(half.blockers.length, 0);
  complete(file, 'T3');
  const passes = qualify(inspection, file);
  assert.equal(passes.state, 'eligible');
  assert.deepEqual(passes.coverage.counts, { A: 2, B: 1 });
  assert.deepEqual(passes.coverage.missingBoxes, []);
  const cover = lot('P-022');
  const other = fresh();
  for (const unit of ['T1', 'T2', 'T3']) {
    complete(other, unit, { thickness: { value: 750 }, distortion: { value: 22 } }, cover);
  }
  const waiting = qualify(cover, other);
  assert.equal(waiting.state, 'incomplete');
  assert.deepEqual(waiting.coverage.missingBoxes, ['B']);
  complete(other, 'T4', { thickness: { value: 750 }, distortion: { value: 22 } }, cover);
  assert.equal(qualify(cover, other).state, 'eligible');
});

test('额外受测样件若超差也会阻断，数值分布标记有效证据', () => {
  const file = fresh();
  for (const unit of ['T1', 'T2', 'T3']) complete(file, unit);
  complete(file, 'T4', { thickness: { value: 1021 }, visual: { value: 'mark' } });
  const check = qualify(inspection, file);
  assert.equal(check.coverage.complete, 3);
  assert.equal(check.state, 'blocked');
  assert.deepEqual(check.blockers.map(row => [row.unit, row.metric, row.status]), [
    ['T4', 'thickness', 'outlier'], ['T4', 'visual', 'outlier'],
  ]);
  const range = distribution(check, 'thickness');
  assert.deepEqual(range.range, { min: 980, max: 1020 });
  assert.equal(range.revision, 12);
  assert.equal(range.points.length, 4);
  assert.deepEqual(range.points.at(-1), { unit: 'T4', box: 'B', id: 10, state: 'outlier', value: 1021 });
});

test('TSV 保持行号，预览可以指出中途错误且不会登记可用行', () => {
  const file = fresh();
  const uploaded = sheet(['T1', 'thickness', 'gauge', time, '1000', '检测组', '', ''],
    ['T1', 'distortion', 'gauge', time, '20', '检测组', '', ''],
    ['T1', 'visual', 'lens', time, 'mark', '检测组', '', '']);
  const rows = parseSheet('\uFEFF' + uploaded);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].value, 1000);
  assert.equal(rows[0].replaces, null);
  assert.equal(rows[2].value, 'mark');
  const check = previewSheet(inspection, file, { sheet: uploaded }, stamp);
  assert.equal(check.revision, 0);
  assert.deepEqual(check.errors, [{ line: 3, code: 'instrument', message: '设备不适用于该指标' }]);
  assert.deepEqual(check.records.map(row => row.metric), ['thickness', 'visual']);
  assert.deepEqual(file.readings, []);
  assert.throws(() => applySheet(inspection, file, { expected: 0, sheet: uploaded }, stamp),
    { code: 'sheet-validation', status: 422 });
  assert.deepEqual(file.readings, []);
  assert.throws(() => parseSheet('bad\nx'), { code: 'sheet-header' });
  assert.throws(() => parseSheet(header + '\nT1\tthickness'), { code: 'sheet-columns' });
  assert.throws(() => parseSheet(uploaded.replace('1000', '1e3')), { code: 'sheet-value' });
});

test('同一清单按出现顺序接替原证据，预览修订变动后须重取', () => {
  const file = fresh();
  const imported = sheet(['T3', 'thickness', 'expired', '2026-12-02T09:00:00.000Z', '1004', '检测组', '', ''],
    ['T3', 'thickness', 'gauge', time, '1002', '检测组', '1', '检查设备有效期']);
  const result = previewSheet(inspection, file, { sheet: imported }, stamp);
  assert.deepEqual(result.records.map(row => [row.id, row.valid, row.replaces]), [[1, false, null], [2, true, 1]]);
  assert.deepEqual(result.errors, []);
  check(file, 'T1', 'thickness');
  assert.throws(() => applySheet(inspection, file, { expected: result.revision, sheet: imported }, stamp),
    { code: 'stale', status: 409 });
  assert.equal(file.readings.length, 1);
  assert.throws(() => applySheet(inspection, file, { expected: 1, sheet: imported }, stamp),
    { code: 'sheet-validation' });
  const adjusted = imported.replace('\t1\t检查设备', '\t2\t检查设备');
  assert.equal(applySheet(inspection, file, { expected: 1, sheet: adjusted }, stamp).length, 2);
  assert.equal(file.readings.at(-1).replaces, 2);
});
