import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openLedger } from '../book/ledger.js';
import { station } from '../server.js';
import { seedReleasedCover } from '../proof/rework-setup.js';

async function serve(t) {
  const folder = await mkdtemp(join(tmpdir(), 'pilot-rework-http-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const reg = openLedger(':memory:', () => new Date('2026-12-10T10:30:00.000Z'));
  seedReleasedCover(reg);
  const app = station(reg, folder);
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    reg.close();
  });
  const url = 'http://127.0.0.1:' + app.address().port;
  const get = route => fetch(url + route);
  const post = (operation, request, data, id = 'P-023') => fetch(url + '/api/' + operation, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, request, data }),
  });
  return { get, post, url };
}

const plan = [
  { slot: 'T1', process: 'single' },
  { slot: 'T2', process: 'single' },
  { slot: 'T3', process: 'replaced', serial: 'SN-CV-2612-0317' },
  { slot: 'T4', process: 'multi' },
];

test('返工 HTTP 建单、紧凑直达视图、更正与追溯贯通', async t => {
  const { get, post } = await serve(t);
  const created = await post('rework-create', 'http-rw-create-01', {
    id: 'RW-P023-01', number: 1, inspector: '林工', reason: 'HTTP 返工', objects: plan,
  });
  assert.equal(created.status, 201);
  const createdJson = await created.json();
  assert.equal(createdJson.result.id, 'RW-P023-01');
  assert.deepEqual(createdJson.result.carried, ['T1:thickness', 'T2:thickness']);

  const viewResponse = await get('/api/rework?id=P-023&rw=RW-P023-01');
  assert.equal(viewResponse.status, 200);
  const viewText = await viewResponse.text();
  assert.ok(Buffer.byteLength(viewText) < 2200, '直达返工接口体应保持精简，实际 ' + Buffer.byteLength(viewText));
  const view = JSON.parse(viewText);
  assert.equal(view.items.length, 12);
  assert.equal(view.src.m.includes('MAT-CERT-20261129-03'), true);
  assert.equal(view.next.k, 'T1:distortion');

  const correction = await post('correction', 'http-corr-01', {
    reading: 4, by: '何经办', reason: '誊号更正', value: 758,
  });
  assert.equal(correction.status, 201);
  const refreshed = await (await get('/api/rework?id=P-023&rw=RW-P023-01')).json();
  const t2 = refreshed.items.find(item => item.k === 'T2:thickness');
  assert.equal(t2.x.id, 'C1');
  assert.equal(t2.z, 'recheck');

  const trace = await (await get('/api/rework-trace?id=P-023&rw=RW-P023-01&q=T3')).json();
  const group = trace.groups.find(row => row.key === 'T3:thickness');
  assert.ok(group.original.some(match => match.readingId === 7 && match.physicalId === 'P023-T3'));

  const missing = await get('/api/rework?id=P-023&rw=RW-NOPE');
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, 'rework');

  const badToken = await post('rework-check', 'short', { rw: 'RW-P023-01', oid: 'O1', checker: '林工' });
  assert.equal(badToken.status, 400);
  assert.equal((await badToken.json()).code, 'token');
});

test('换件凭证接口的影响响应足够小且只处理指定实物', async t => {
  const { get, post } = await serve(t);
  await post('rework-create', 'http-rw-create-02', {
    id: 'RW-P023-02', number: 1, inspector: '林工', reason: '凭证预算', objects: plan,
  });
  await post('rework-reading', 'http-early-t3-01', {
    rw: 'RW-P023-02', expected: 0, key: 'T3:thickness', instrument: 'gauge',
    at: '2026-12-10T09:05:00.000Z', value: 768, analyst: '林工',
  });
  const cert = await post('rework-replace', 'http-cert-01', {
    rw: 'RW-P023-02', expected: 1, oid: 'O3', certNo: 'HC-2612-09', by: '陆凭证',
  });
  assert.equal(cert.status, 201);
  const raw = await cert.text();
  assert.ok(Buffer.byteLength(raw) < 2772, '含响应包装的凭证响应体应小于 2772 字节（加响应头 ≤3 KiB），实际 ' +
    Buffer.byteLength(raw));
  const body = JSON.parse(raw);
  assert.equal(body.result.affected.length, 3);
  assert.ok(body.result.continuable.includes('T1:distortion'));
  // 其他实物的项目不受这张 T3 凭证影响。
  assert.ok(!body.result.affected.some(row => row.key.startsWith('T1:')));
  const recheck = await get('/api/rework?id=P-023&rw=RW-P023-02');
  const model = await recheck.json();
  const o3 = model.objs.find(object => object.o === 'O3');
  assert.equal(o3.cn, 'HC-2612-09');
});
