import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openLedger } from '../book/ledger.js';
import { fixtureRow, seed, seedRework, stamp } from '../lot/fixtures.js';
import { station } from '../server.js';

async function serve(t, populated) {
  const folder = await mkdtemp(join(tmpdir(), 'pilot-http-'));
  const reg = openLedger(join(folder, 'seed.sqlite3'), () => new Date(stamp));
  if (populated) seed(reg);
  await mkdir(join(folder, 'assets'));
  await writeFile(join(folder, 'assets', 'app-1.js'), 'export {};');
  await writeFile(join(folder, 'index.html'), '<title>中试台</title>');
  const app = station(reg, folder);
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    reg.close();
    await rm(folder, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + app.address().port;
  const get = route => fetch(url + route);
  const post = (operation, request, data, id = 'P-021') => fetch(url + '/api/' + operation, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, request, data }),
  });
  return { get, post, url };
}

const approve = { expected: 9, outcome: 'release', inspector: '吴工', note: '最终核验' };
const head = 'unit\tmetric\tinstrument\tat\tvalue\tanalyst\treplaces\treason';

test('浏览器所用 HTTP 接口贯通隔离、复测、签发、冻结分布与 CSV', async t => {
  const { get, post } = await serve(t, true);
  const block = await post('sign', 'approve-lot', approve);
  assert.equal(block.status, 422);
  const invalid = await block.json();
  assert.equal(invalid.details.state, 'blocked');
  assert.equal(invalid.details.blockers[0].id, 7);
  const hold = await post('sign', 'keep-old-hold', { ...approve, outcome: 'hold' });
  assert.equal(hold.status, 201);
  const old = await hold.json();
  const recheck = fixtureRow('T3', 'thickness', { at: '2026-12-06T10:00:00.000Z',
    replaces: 7, reason: '读数复查', value: 988 });
  const corrected = await post('reading', 'retest-v-07', recheck);
  assert.equal(corrected.status, 201);
  assert.equal((await corrected.json()).revision, 10);
  const outOfDate = await post('sign', 'approve-lot', approve);
  assert.equal(outOfDate.status, 409);
  assert.deepEqual((await outOfDate.json()).details, { revision: 10 });
  const settled = await post('sign', 'approve-lot', { ...approve, expected: 10 });
  assert.equal(settled.status, 201);
  const report = await settled.json();
  const available = await (await get('/api/lots?q=P-021')).json();
  assert.equal(available.rows[0].outcome, 'release');
  assert.equal(available.rows[0].dirty, false);
  const sealed = await (await get('/api/decision?id=P-021&number=1')).json();
  assert.deepEqual(sealed, old.result);
  const nowChart = await (await get('/api/distribution?id=P-021&metric=thickness')).json();
  const priorChart = await (await get('/api/distribution?id=P-021&metric=thickness&number=1')).json();
  assert.equal(nowChart.points.at(-1).id, 10);
  assert.equal(priorChart.points.at(-1).id, 7);
  const source = await (await get('/api/evidence?id=P-021&number=2&reading=10')).json();
  assert.equal(source.prior.id, 7);
  assert.equal(source.digest, report.result.digest);
  const csv = await get('/api/certificate?id=P-021&number=2');
  assert.equal(csv.headers.get('content-disposition'), 'attachment; filename="P-021-2.csv"');
  assert.match(await csv.text(), /P-021,2,release,T3,B,thickness,10,988/);
  assert.equal((await get('/api/certificate?id=P-022&number=2')).status, 404);
  const delta = await (await get('/api/changes?id=P-021&before=1&after=2')).json();
  assert.equal(delta.observations[0].current.id, 10);
});

test('导入与单笔录入竞争时整批提交失败且可重查，同版签发仅一次', async t => {
  const { get, post } = await serve(t, false);
  const line = 'T1\tthickness\tgauge\t2026-12-04T09:00:00.000Z\t998\t吴工\t\t';
  const imported = { sheet: head + '\n' + line };
  const view = await post('sheet-preview', 'import-try-a', imported);
  assert.equal(view.status, 200);
  const planned = await view.json();
  assert.equal(planned.revision, 0);
  assert.equal(planned.records[0].id, 1);
  assert.equal((await post('reading', 'parallel-line', fixtureRow('T2', 'visual'))).status, 201);
  const stale = await post('import', 'import-commit', { ...imported, expected: 0 });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, 'stale');
  const diagnosed = await (await get('/api/history?id=P-021')).json();
  assert.deepEqual(diagnosed.readings.map(row => row.unit), ['T2']);
  const successful = await post('import', 'import-commit', { ...imported, expected: 1 });
  assert.equal(successful.status, 201);
  const result = await successful.json();
  assert.equal(result.revision, 2);
  assert.equal(result.result[0].id, 2);
  const duplicate = await post('import', 'import-commit', { ...imported, expected: 1 });
  assert.equal(duplicate.status, 200);
  assert.deepEqual(await duplicate.json(), { ...result, replayed: true });
  const payload = { ...approve, expected: 2, outcome: 'hold' };
  const responses = await Promise.all([post('sign', 'competition-a', payload), post('sign', 'competition-b', payload)]);
  assert.deepEqual(responses.map(row => row.status).sort(), [201, 409]);
  const list = await (await get('/api/archive?id=P-021')).json();
  assert.equal(list.records.length, 1);
});

test('返工 HTTP 接口贯通创建、状态、凭证、检测、签发与凭据归属', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'pilot-http-'));
  const reg = openLedger(join(folder, 'seed.sqlite3'), () => new Date(stamp));
  seedRework(reg);
  await mkdir(join(folder, 'assets'));
  await writeFile(join(folder, 'index.html'), '<title>中试台</title>');
  const app = station(reg, folder);
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    reg.close();
    await rm(folder, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + app.address().port;
  const get = route => fetch(url + route);
  const post = (operation, request, data, id = 'P-026-R1') => fetch(url + '/api/' + operation, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, request, data }),
  });

  const status = await (await get('/api/rework?id=P-026-R1')).json();
  assert.equal(status.state, 'incomplete');
  assert.deepEqual(status.next, { unit: 'T1', metric: 'distortion' });
  assert.equal(status.units.find(row => row.unit === 'T4').findings[0].status, 'corrected');
  assert.equal((await get('/api/rework?id=P-099-R1')).status, 404);
  assert.equal((await get('/api/rework-decision?id=P-026-R1&number=1')).status, 404);

  const voucher = await post('rework-voucher', 'voucher-t3', { unit: 'T3', code: 'V-501',
    at: '2026-12-08T09:00:00.000Z', by: '物流组' });
  assert.equal(voucher.status, 201);
  const impact = await voucher.json();
  assert.equal(impact.result.findings[0].status, 'olditem');
  assert.deepEqual(impact.result.attributed, [{ id: 2, item: 'original' }]);
  assert.ok(JSON.stringify(impact).length < 3072);
  const replay = await post('rework-voucher', 'voucher-t3', { unit: 'T3', code: 'V-501',
    at: '2026-12-08T09:00:00.000Z', by: '物流组' });
  assert.equal(replay.status, 200);

  const rows = [
    ['T1', 'distortion', 'flat', 20], ['T1', 'visual', 'lens', 'clear'],
    ['T2', 'distortion', 'flat', 21], ['T2', 'visual', 'lens', 'clear'],
    ['T3', 'thickness', 'gauge', 758, 2, '更换后实测新件'], ['T3', 'distortion', 'flat', 19], ['T3', 'visual', 'lens', 'clear'],
    ['T4', 'thickness', 'gauge', 757], ['T4', 'distortion', 'flat', 22], ['T4', 'visual', 'lens', 'clear'],
  ];
  for (const [index, [unit, metric, instrument, value, replaces, reason]] of rows.entries()) {
    const response = await post('rework-reading', 'measure-' + index, {
      unit, metric, instrument, value, at: '2026-12-09T09:0' + index + ':00.000Z',
      analyst: '何工', replaces: replaces ?? null, reason: reason ?? '' });
    assert.equal(response.status, 201);
  }
  const ready = await (await get('/api/rework?id=P-026-R1')).json();
  assert.equal(ready.state, 'eligible');
  const signed = await post('rework-sign', 'sign-rework', { expected: { revision: ready.revision, batch: ready.batchRevision },
    outcome: 'release', inspector: '周工', note: '返工复核完成' });
  assert.equal(signed.status, 201);
  const decision = await signed.json();
  assert.equal(decision.result.readings.length, 13);

  const frozen = await (await get('/api/rework-decision?id=P-026-R1&number=1')).json();
  assert.equal(frozen.digest, decision.result.digest);
  const carryProof = await (await get('/api/rework-evidence?id=P-026-R1&number=1&origin=carry&reading=4')).json();
  assert.equal(carryProof.item, 'original');
  assert.equal(carryProof.source.batch, 'P-026');
  const sessionProof = await (await get('/api/rework-evidence?id=P-026-R1&number=1&origin=session&reading=7')).json();
  assert.equal(sessionProof.item, 'replacement');
  assert.equal(sessionProof.voucher.code, 'V-501');
  assert.equal((await get('/api/rework-evidence?id=P-026-R1&number=1&origin=carry&reading=7')).status, 404);
  const originalProof = await (await get('/api/evidence?id=P-026&number=1&reading=7')).json();
  assert.equal(originalProof.entry.value, 760);
  assert.equal(sessionProof.entry.value, 758);
  const cited = await (await get('/api/evidence?id=P-026&number=1&reading=4')).json();
  assert.deepEqual(cited.citedBy, ['P-026-R1']);
  const reworks = await (await get('/api/reworks?id=P-026')).json();
  assert.equal(reworks.records[0].outcome, 'release');
  assert.equal(reworks.records[0].dirty, false);
});

test('资源缓存策略、已知路径、畸形 JSON 和请求上限各有反馈', async t => {
  const { get, post, url } = await serve(t, false);
  const cold = await get('/');
  assert.equal(cold.headers.get('cache-control'), 'no-cache');
  assert.match(await cold.text(), /中试台/);
  const asset = await get('/assets/app-1.js');
  assert.match(asset.headers.get('cache-control'), /immutable/);
  assert.match(asset.headers.get('content-type'), /javascript/);
  assert.equal(await asset.text(), 'export {};');
  assert.equal((await get('/assets/nothing.js')).status, 404);
  assert.equal((await get('/package.json')).status, 404);
  const path = url + '/api/reading';
  const malformed = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).code, 'json');
  assert.equal((await fetch(path, { method: 'POST', body: '{}' })).status, 415);
  assert.equal((await fetch(path, { method: 'DELETE' })).status, 405);
  assert.equal((await post('reading', 'large-read', { note: '中'.repeat(3000) })).status, 413);
  assert.equal((await get('/api/lots?offset=-2')).status, 400);
  assert.equal((await get('/api/lots?limit=21')).status, 400);
  assert.equal((await get('/api/lots?line=x')).status, 400);
  assert.equal((await get('/api/details?id=toString')).status, 404);
  assert.equal((await get('/api/distribution?id=P-021&metric=visual')).status, 400);
  const body = await get('/api/history?id=P-021');
  assert.equal(body.headers.get('cache-control'), 'no-store');
  assert.equal(body.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(await body.json(), { revision: 0, readings: [] });
});
