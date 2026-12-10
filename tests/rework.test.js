import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openLedger } from '../book/ledger.js';
import { compactRework, projectRework, traceRework } from '../book/rework.js';
import { seed } from '../lot/fixtures.js';
import { createDemoRework, REWORK_ID, seedReleasedCover } from '../proof/rework-setup.js';

const clock = () => new Date('2026-12-10T10:30:00.000Z');
const info = { id: 'P-023', profile: 'cover', title: '设备罩件' };
const ISO_NOW = '2026-12-10T10:30:00.000Z';

function opened(t, filename = ':memory:') {
  const reg = openLedger(filename, clock);
  t.after(() => reg.close());
  return reg;
}

function demoLedger(t) {
  const reg = opened(t);
  const seeded = seedReleasedCover(reg);
  createDemoRework(reg);
  return { reg, release: seeded.release };
}

function model(reg, rwId = REWORK_ID) {
  const file = reg.get('P-023');
  const rw = file.reworks.find(row => row.id === rwId);
  return { file, rw, view: projectRework(info, file, rw) };
}

function rev(reg, rwId = REWORK_ID) {
  return reg.get('P-023').reworks.find(row => row.id === rwId).rev;
}

const FILLS = [
  ['T1:distortion', 'flat', 12, '2026-12-10T09:20:00.000Z'],
  ['T1:visual', 'lens', 'clear', '2026-12-10T09:21:00.000Z'],
  ['T2:distortion', 'flat', 11, '2026-12-10T09:22:00.000Z'],
  ['T2:visual', 'lens', 'clear', '2026-12-10T09:23:00.000Z'],
  ['T3:distortion', 'flat', 19, '2026-12-10T09:24:00.000Z'],
  ['T3:visual', 'lens', 'clear', '2026-12-10T09:25:00.000Z'],
  ['T4:thickness', 'gauge', 764, '2026-12-10T09:26:00.000Z'],
  ['T4:distortion', 'flat', 14, '2026-12-10T09:27:00.000Z'],
  ['T4:visual', 'lens', 'clear', '2026-12-10T09:28:00.000Z'],
];

// 按验收脚本同样的顺序把返工单推进到可签发；可选是否登记 T3 换件凭证。
function completeRework(reg, { withCert = true, withCorrection = true } = {}) {
  reg.perform('rework-reading', 'P-023', 'rw-early-t3-th-01', {
    rw: REWORK_ID, expected: rev(reg), key: 'T3:thickness', instrument: 'gauge',
    at: '2026-12-10T09:05:00.000Z', value: 768, analyst: '林工',
  });
  if (withCert) {
    reg.perform('rework-replace', 'P-023', 'rw-cert-t3-0001', {
      rw: REWORK_ID, expected: rev(reg), oid: 'O3', certNo: 'HC-2612-07', by: '陆凭证',
    });
  }
  reg.perform('rework-reading', 'P-023', 'rw-indep-t2-th-01', {
    rw: REWORK_ID, expected: rev(reg), key: 'T2:thickness', instrument: 'gauge',
    at: '2026-12-10T09:12:00.000Z', value: 757, analyst: '秦工', station: '第二工位',
  });
  if (withCorrection) {
    reg.perform('correction', 'P-023', 'rw-corr-c1-0001', {
      reading: 4, at: '2026-12-10T09:15:00.000Z', by: '何经办',
      reason: '原批 T2 厚度读数誊号错误，该读数应更正为 758', value: 758,
    });
  }
  for (const oid of ['O1', 'O2', 'O3', 'O4']) {
    reg.perform('rework-check', 'P-023', 'rw-check-' + oid + '-0001', {
      rw: REWORK_ID, expected: rev(reg), oid, checker: '林工',
    });
  }
  for (const [key, instrument, value, at] of FILLS) {
    reg.perform('rework-reading', 'P-023', 'rw-fill-' + key.replace(':', '-') + '-01', {
      rw: REWORK_ID, expected: rev(reg), key, instrument, at, value, analyst: '林工',
    });
  }
}

test('返工建单从原放行签发取材料，并按实物与工序决定厚度沿用', t => {
  const { reg, release } = demoLedger(t);
  const { view } = model(reg);
  assert.equal(release.material.cert, 'MAT-CERT-20261129-03');
  assert.deepEqual(view.items.filter(i => i.carry).map(i => i.key), ['T1:thickness', 'T2:thickness']);
  const t1 = view.items.find(i => i.key === 'T1:thickness');
  const t2 = view.items.find(i => i.key === 'T2:thickness');
  assert.equal(t1.carry.readingId, 1);
  assert.equal(t1.carry.physicalId, 'P023-T1');
  assert.equal(t1.carry.digest, release.digest);
  assert.equal(t2.carry.readingId, 4);
  assert.equal(t2.carry.physicalId, 'P023-T2');
  const t3 = view.items.find(i => i.key === 'T3:thickness');
  assert.equal(t3.carry, null);
  assert.equal(t3.physicalId, 'P023-T3-NEW');
  const t4 = view.items.find(i => i.key === 'T4:thickness');
  assert.equal(t4.carry, null);
  assert.equal(view.next.key, 'T1:distortion');
  assert.equal(view.evaluation.state, 'incomplete');
  const compact = compactRework({ ...view, now: ISO_NOW });
  assert.ok(Buffer.byteLength(JSON.stringify(compact)) < 2048, '直达页紧凑视图应小于 2 KiB');
});

test('只有设备罩件且来源为放行签发才能创建返工', t => {
  const reg = opened(t);
  seed(reg);
  reg.perform('sign', 'P-022', 'p022-hold-0001', {
    expected: 6, outcome: 'hold', inspector: '纪工', note: '覆盖不足隔离',
  });
  assert.throws(() => reg.perform('rework-create', 'P-021', 'rw-bad-profile-1', {
    id: 'RW-P021-01', number: 1, inspector: '林工', reason: 'x', objects: [],
  }), { code: 'rework-profile', status: 422 });
  assert.throws(() => reg.perform('rework-create', 'P-022', 'rw-bad-source-01', {
    id: 'RW-P022-01', number: 1, inspector: '林工', reason: 'x', objects: [],
  }), { code: 'source-release', status: 422 });
  assert.throws(() => reg.perform('rework-create', 'P-999', 'rw-bad-batch-01', {
    number: 1, inspector: '林工', reason: 'x', objects: [],
  }), { code: 'batch', status: 404 });
});

test('返工检测带乐观版本、设备指标边界和实物归属校验', t => {
  const { reg } = demoLedger(t);
  const first = reg.perform('rework-reading', 'P-023', 'rw-early-t3-th-02', {
    rw: REWORK_ID, expected: 0, key: 'T3:thickness', instrument: 'gauge',
    at: '2026-12-10T09:05:00.000Z', value: 768, analyst: '林工',
  });
  assert.equal(first.result.reading.rid, 1);
  assert.equal(first.result.reading.objectId, 'P023-T3-NEW');
  assert.throws(() => reg.perform('rework-reading', 'P-023', 'rw-stale-read-01', {
    rw: REWORK_ID, expected: 0, key: 'T1:distortion', instrument: 'flat',
    at: '2026-12-10T09:20:00.000Z', value: 12, analyst: '林工',
  }), { code: 'stale', status: 409 });
  assert.throws(() => reg.perform('rework-reading', 'P-023', 'rw-bad-object-01', {
    rw: REWORK_ID, expected: rev(reg), key: 'T1:distortion', instrument: 'flat',
    at: '2026-12-10T09:20:00.000Z', value: 12, analyst: '林工', objectId: 'P023-T3-OLD',
  }), { code: 'object' });
  assert.throws(() => reg.perform('rework-reading', 'P-023', 'rw-bad-device-01', {
    rw: REWORK_ID, expected: rev(reg), key: 'T1:thickness', instrument: 'flat',
    at: '2026-12-10T09:20:00.000Z', value: 12, analyst: '林工',
  }), { code: 'instrument' });
});

test('换件凭证把先登结果核对到更换后实物并给出影响与可继续检查', t => {
  const { reg } = demoLedger(t);
  reg.perform('rework-reading', 'P-023', 'rw-early-t3-th-03', {
    rw: REWORK_ID, expected: 0, key: 'T3:thickness', instrument: 'gauge',
    at: '2026-12-10T09:05:00.000Z', value: 768, analyst: '林工',
  });
  const cert = reg.perform('rework-replace', 'P-023', 'rw-cert-t3-0002', {
    rw: REWORK_ID, expected: 1, oid: 'O3', certNo: 'HC-2612-07', by: '陆凭证',
  });
  assert.equal(cert.result.certNo, 'HC-2612-07');
  assert.deepEqual(cert.result.confirmed, {
    oldPid: 'P023-T3', newPid: 'P023-T3-NEW', serial: 'SN-CV-2612-0317',
  });
  const th = cert.result.affected.find(row => row.key === 'T3:thickness');
  assert.equal(th.verdict, 'same-object');
  assert.equal(th.reading, 1);
  assert.deepEqual(cert.result.retained, [{ rid: 1, key: 'T3:thickness', pid: 'P023-T3-NEW', verdict: 'same-object' }]);
  assert.equal(cert.result.continuable.length, 10);
  assert.ok(cert.result.continuable.includes('T1:distortion'));
  assert.ok(cert.result.continuable.includes('T3:thickness'));
  assert.ok(Buffer.byteLength(JSON.stringify(cert.result)) < 2400);
  assert.throws(() => reg.perform('rework-replace', 'P-023', 'rw-cert-dup-001', {
    rw: REWORK_ID, expected: rev(reg), oid: 'O3', certNo: 'HC-2612-08', by: '陆凭证',
  }), { code: 'cert-duplicate', status: 409 });
});

test('原批更正使仍被引用的沿用项必须重核，独立返工实测不受牵连', t => {
  const { reg } = demoLedger(t);
  reg.perform('correction', 'P-023', 'rw-corr-only-001', {
    reading: 4, by: '何经办', reason: '原批 T2 厚度读数誊号错误', value: 758,
  });
  let { view } = model(reg);
  const t2 = view.items.find(i => i.key === 'T2:thickness');
  assert.equal(t2.state, 'recheck');
  assert.equal(t2.status, 'recheck');
  assert.equal(t2.correction.id, 'C1');
  assert.match(t2.blocker.reason, /C1/);
  assert.equal(view.evaluation.state, 'blocked');
  assert.throws(() => reg.perform('rework-sign', 'P-023', 'rw-sign-blocked-01', {
    rw: REWORK_ID, expected: 0, outcome: 'release', inspector: '林工', note: 'x',
  }), { code: 'blocked', status: 422 });

  // 另一工位已在返工件上独立检完同一项。
  reg.perform('rework-reading', 'P-023', 'rw-indep-t2-th-02', {
    rw: REWORK_ID, expected: 0, key: 'T2:thickness', instrument: 'gauge',
    at: '2026-12-10T09:12:00.000Z', value: 757, analyst: '秦工', station: '第二工位',
  });
  ({ view } = model(reg));
  const resolved = view.items.find(i => i.key === 'T2:thickness');
  assert.equal(resolved.state, 'measured');
  assert.equal(resolved.status, 'pass');
  assert.equal(resolved.active.rid, 1);
  assert.equal(resolved.active.station, '第二工位');
  assert.ok(resolved.correction);
  assert.equal(resolved.blocker, null);
});

test('实物核查与换件凭证是放行签发的硬前置，签发后冻结且新旧证据可追溯', t => {
  const { reg, release } = demoLedger(t);
  completeRework(reg);
  const { file, rw, view } = model(reg);
  assert.equal(view.evaluation.state, 'eligible');
  assert.equal(view.evaluation.satisfied, 12);
  assert.equal(view.evaluation.objectsOk, 4);
  const signed = reg.perform('rework-sign', 'P-023', 'rw-sign-final-01', {
    rw: REWORK_ID, expected: rw.rev, outcome: 'release', inspector: '林工',
    note: '返工复验合格',
  });
  assert.equal(signed.result.kind, 'rework-release');
  assert.equal(signed.result.outcome, 'release');
  assert.match(signed.result.digest, /^[0-9a-f]{64}$/);
  assert.equal(signed.result.sourceDigest, release.digest);
  assert.throws(() => reg.perform('rework-sign', 'P-023', 'rw-sign-again-01', {
    rw: REWORK_ID, expected: rev(reg), outcome: 'release', inspector: '林工', note: '再签',
  }), { code: 'signed', status: 409 });

  const traceT3 = traceRework(info, file, file.reworks[0], 'T3');
  const groupT3 = traceT3.groups.find(g => g.key === 'T3:thickness');
  const original = groupT3.original.find(m => m.readingId === 7);
  const rework = groupT3.rework.find(m => m.rid === 1);
  assert.equal(original.scope, 'original');
  assert.equal(original.physicalId, 'P023-T3');
  assert.equal(original.releaseLabel, 'P-023-1');
  assert.equal(rework.scope, 'rework');
  assert.equal(rework.physicalId, 'P023-T3-NEW');
  assert.equal(rework.certNo, 'HC-2612-07');

  const traceOne = traceRework(info, file, file.reworks[0], '1');
  const t1 = traceOne.groups.find(g => g.key === 'T1:thickness');
  const t3 = traceOne.groups.find(g => g.key === 'T3:thickness');
  assert.equal(t1.original[0].readingId, 1);
  assert.equal(t1.original[0].physicalId, 'P023-T1');
  assert.equal(t3.rework[0].rid, 1);
  assert.equal(t3.rework[0].physicalId, 'P023-T3-NEW');

  const compact = compactRework({ ...model(reg).view, now: ISO_NOW });
  assert.equal(compact.rel.d, signed.result.digest);
  assert.equal(compact.rel.sd, release.digest);
});

test('缺少实物核查或换件凭证时不能签发放行', t => {
  const { reg } = demoLedger(t);
  // 不登记 T3 凭证，完成检测与四件实物核查。
  completeRework(reg, { withCert: false, withCorrection: false });
  const { rw, view } = model(reg);
  assert.equal(view.evaluation.state, 'eligible');
  assert.throws(() => reg.perform('rework-sign', 'P-023', 'rw-sign-no-cert-01', {
    rw: REWORK_ID, expected: rw.rev, outcome: 'release', inspector: '林工', note: 'x',
  }), { code: 'cert', status: 422, details: { certMissing: ['O3'] } });

  // 另一张返工单完全不做实物核查：项目齐备也被 objects 闸门拦截。
  reg.perform('rework-create', 'P-023', 'rw-create-demo-2', {
    id: 'RW-P023-02', number: 1, inspector: '林工', reason: '第二张返工单',
    objects: [
      { slot: 'T1', process: 'single' }, { slot: 'T2', process: 'single' },
      { slot: 'T3', process: 'single' }, { slot: 'T4', process: 'multi' },
    ],
  });
  const rw2 = reg.get('P-023').reworks.find(r => r.id === 'RW-P023-02');
  for (const key of ['T1:distortion', 'T1:visual', 'T2:thickness', 'T2:distortion', 'T2:visual',
    'T3:thickness', 'T3:distortion', 'T3:visual', 'T4:thickness', 'T4:distortion', 'T4:visual']) {
    const metric = key.split(':')[1];
    const instrument = metric === 'visual' ? 'lens' : metric === 'distortion' ? 'flat' : 'gauge';
    const value = metric === 'visual' ? 'clear' : metric === 'thickness' ? 760 : 12;
    reg.perform('rework-reading', 'P-023', 'rw2-fill-' + key.replace(':', '-'), {
      rw: 'RW-P023-02', expected: rev(reg, 'RW-P023-02'), key, instrument,
      at: '2026-12-10T09:30:00.000Z', value, analyst: '林工',
    });
  }
  assert.throws(() => reg.perform('rework-sign', 'P-023', 'rw-sign-no-check-01', {
    rw: 'RW-P023-02', expected: rw2.rev + 1, outcome: 'release', inspector: '林工', note: 'x',
  }), { code: 'stale', status: 409 });
  assert.throws(() => reg.perform('rework-sign', 'P-023', 'rw-sign-no-check-02', {
    rw: 'RW-P023-02', expected: rev(reg, 'RW-P023-02'), outcome: 'release', inspector: '林工', note: 'x',
  }), { code: 'objects', status: 422 });
});

test('返工办理号重放只产生一次建单，账册重启校验返工签发', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'pilot-rework-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, 'rework.sqlite3');
  const reg = openLedger(filename, clock);
  seedReleasedCover(reg);
  const payload = {
    id: REWORK_ID, number: 1, inspector: '林工', reason: '持久化返工',
    objects: [
      { slot: 'T1', process: 'single', surface: '外表面' },
      { slot: 'T2', process: 'single', surface: '内表面' },
      { slot: 'T3', process: 'replaced', serial: 'SN-CV-2612-0317' },
      { slot: 'T4', process: 'multi', surface: '两面' },
    ],
  };
  const first = reg.perform('rework-create', 'P-023', 'rw-create-persist-1', payload);
  const replay = reg.perform('rework-create', 'P-023', 'rw-create-persist-1', payload);
  assert.equal(replay.replayed, true);
  assert.equal(reg.get('P-023').reworks.length, 1);
  assert.equal(replay.result.id, first.result.id);
  completeRework(reg);
  reg.perform('rework-sign', 'P-023', 'rw-sign-persist-1', {
    rw: REWORK_ID, expected: rev(reg), outcome: 'release', inspector: '林工', note: '持久化签发',
  });
  reg.close();
  const reopened = openLedger(filename, clock);
  try {
    const file = reopened.get('P-023');
    assert.equal(file.reworks.length, 1);
    assert.equal(file.reworks[0].release.outcome, 'release');
    assert.equal(file.corrections[0].id, 'C1');
  } finally {
    reopened.close();
  }
});
