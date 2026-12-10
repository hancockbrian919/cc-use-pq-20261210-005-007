import { lot, profiles } from '../lot/catalog.js';
import { instruments } from '../qualification/readings.js';
import { captureRework, itemFor, pendingList, planUnits, qualifyRework, registerVoucher,
  syncRevision, voucherCount } from '../qualification/rework.js';
import { integer, requireTruth, str } from '../qualification/values.js';
import { cert, decisionAt, seal } from './releases.js';

export function openRework(count, info, file, raw, at) {
  const source = integer(raw.source, 1, 999999, '原签发号');
  const decision = decisionAt(file, source);
  requireTruth(decision.outcome === 'release', 'source', '仅可从放行签发创建返工', 422);
  return { id: info.id + '-R' + (count + 1), batch: info.id, source: decision.number, createdAt: at,
    createdBy: str(raw.by, 28, '经办人'), units: planUnits(info, decision, raw),
    readings: [], decisions: [], revision: 0 };
}

function sessionReading({ info, rework, batchFile }, raw, at) {
  const row = captureRework(info, rework, raw, at);
  syncRevision(rework);
  const check = qualifyRework(info, rework, batchFile);
  const unit = check.units.find(item => item.unit === raw.unit);
  return { unit: raw.unit, reading: row,
    finding: unit.findings.find(item => item.metric === raw.metric), complete: unit.complete,
    next: check.next, state: check.state, covered: check.complete };
}

function voucherArrived({ info, rework, batchFile }, raw, at) {
  const voucher = registerVoucher(info, rework, raw, at);
  syncRevision(rework);
  const check = qualifyRework(info, rework, batchFile);
  const plan = rework.units.find(row => row.unit === raw.unit);
  return { unit: raw.unit, voucher,
    attributed: rework.readings.filter(row => row.unit === raw.unit)
      .map(row => ({ id: row.id, item: itemFor(plan, row) })),
    findings: check.units.find(row => row.unit === raw.unit).findings,
    next: check.next, state: check.state, pending: pendingList(check) };
}

function signRework({ info, rework, batchFile }, raw, at) {
  const expected = raw.expected ?? {};
  requireTruth(expected.revision === rework.revision && expected.batch === batchFile.revision,
    'stale', '返工证据已变化，必须重新核对', 409,
    { revision: rework.revision, batch: batchFile.revision });
  requireTruth(['release', 'hold'].includes(raw.outcome), 'outcome', '请选择放行或隔离');
  const last = rework.decisions.at(-1);
  requireTruth(!(last && last.evidenceRevision === rework.revision && last.batchRevision === batchFile.revision),
    'signed', '此版证据已有结论', 409);
  const evaluation = qualifyRework(info, rework, batchFile);
  if (raw.outcome === 'release') {
    requireTruth(evaluation.state === 'eligible', 'blocked', '返工项目未核完或结果不符合放行要求', 422,
      { state: evaluation.state, blockers: evaluation.blockers, next: evaluation.next });
  }
  const referenced = new Set(evaluation.units.flatMap(row =>
    row.findings.filter(finding => finding.basis === 'carry').map(finding => finding.id)));
  const carried = batchFile.readings.filter(row => referenced.has(row.id))
    .map(row => ({ origin: 'carry', item: 'original', row: structuredClone(row) }));
  const session = rework.readings.map(row => ({ origin: 'session',
    item: itemFor(rework.units.find(plan => plan.unit === row.unit), row), row: structuredClone(row) }));
  const payload = { id: rework.id, batch: info.id, source: rework.source,
    number: rework.decisions.length + 1, evidenceRevision: rework.revision,
    batchRevision: batchFile.revision, at, outcome: raw.outcome,
    inspector: str(raw.inspector, 28, '质量负责人'), note: str(raw.note, 160, '签发说明'),
    evaluation, vouchers: rework.units.filter(row => row.voucher)
      .map(row => ({ unit: row.unit, ...row.voucher })),
    readings: [...carried, ...session] };
  const decision = { ...payload, digest: seal(payload) };
  rework.decisions.push(decision);
  return decision;
}

export const reworkOperations = {
  'rework-reading': sessionReading,
  'rework-voucher': voucherArrived,
  'rework-sign': signRework,
};

export function decisionAtRework(rework, number) {
  const found = rework.decisions[number - 1];
  requireTruth(found && found.number === number, 'decision', '未找到该签发记录', 404);
  return cert(found);
}

export function reworkEvidence(decision, origin, id) {
  requireTruth(['carry', 'session'].includes(origin), 'origin', '需要指明证据归属');
  const entry = decision.readings.find(row => row.origin === origin && row.row.id === id);
  requireTruth(entry, 'reading', '签发时没有这条读数', 404);
  const finding = decision.evaluation.units.find(row => row.unit === entry.row.unit)
    .findings.find(row => row.metric === entry.row.metric);
  const chain = decision.readings.filter(row => row.origin === origin &&
    row.row.unit === entry.row.unit && row.row.metric === entry.row.metric);
  const also = decision.readings.find(row => row.origin !== origin && row.row.id === id) ?? null;
  return { id: decision.id, number: decision.number, evidenceRevision: decision.evidenceRevision,
    origin, item: entry.item, entry: entry.row,
    source: origin === 'carry' ? { batch: decision.batch, decision: decision.source } : null,
    voucher: decision.vouchers.find(row => row.unit === entry.row.unit) ?? null,
    applied: finding.basis === origin && finding.id === id, finding: finding.status,
    prior: chain.find(row => row.row.id === entry.row.replaces)?.row ?? null,
    replacement: chain.find(row => row.row.replaces === id)?.row ?? null,
    also: also ? { origin: also.origin, id: also.row.id, item: also.item } : null };
}

export function reworkStatus(info, rework, batchFile, now) {
  const check = qualifyRework(info, rework, batchFile);
  return { id: rework.id, batch: rework.batch, title: info.title, source: rework.source,
    revision: rework.revision, batchRevision: batchFile.revision,
    state: check.state, complete: check.complete, total: check.total, next: check.next,
    units: check.units,
    decisions: rework.decisions.map(({ number, evidenceRevision, outcome, at, digest }) =>
      ({ number, evidenceRevision, outcome, at, digest })).toReversed(),
    instruments, now };
}

export function reworkBrief(info, rework, batchFile) {
  const check = qualifyRework(info, rework, batchFile);
  const final = rework.decisions.at(-1);
  return { id: rework.id, source: rework.source, createdAt: rework.createdAt,
    revision: rework.revision, state: check.state, complete: check.complete, total: check.total,
    outcome: final?.outcome ?? null, number: final?.number ?? null,
    dirty: !!final && (final.evidenceRevision !== rework.revision ||
      final.batchRevision !== batchFile.revision) };
}

export function verifyRework(row, batchFile) {
  const rework = JSON.parse(row.contents);
  const info = lot(rework.batch);
  const naming = /^(.+)-R(\d{1,3})$/.exec(rework.id);
  requireTruth(info && naming && naming[1] === rework.batch && Number(naming[2]) >= 1 &&
    row.id === rework.id && row.version === rework.revision, 'storage', '返工文件标识或版本损坏', 500);
  const spec = profiles[info.profile];
  requireTruth(rework.revision === rework.readings.length + voucherCount(rework) &&
    Array.isArray(rework.readings) && Array.isArray(rework.decisions) &&
    rework.readings.every((reading, index) => reading.id === index + 1) &&
    rework.units.length === spec.units.length &&
    rework.units.every(plan => spec.units.includes(plan.unit) &&
      ['surface', 'replaced'].includes(plan.handling)),
  'storage', '返工文件版本或检测编号损坏', 500);
  for (const plan of rework.units) {
    for (const [metric, id] of Object.entries(plan.carry)) {
      requireTruth(metric === 'thickness' && plan.handling === 'surface' &&
        batchFile.readings.some(reading => reading.id === id && reading.unit === plan.unit &&
          reading.metric === 'thickness'),
      'storage', '返工沿用证据没有对应的原批读数', 500);
    }
  }
  for (const [index, decision] of rework.decisions.entries()) {
    cert(decision);
    const before = rework.decisions[index - 1];
    requireTruth(decision.id === rework.id && decision.batch === rework.batch &&
      decision.source === rework.source && decision.number === index + 1 &&
      decision.evidenceRevision <= rework.revision &&
      (!before || decision.evidenceRevision > before.evidenceRevision ||
        (decision.evidenceRevision === before.evidenceRevision &&
          decision.batchRevision > before.batchRevision)),
    'storage', '返工签发记录没有对应的检测证据', 500);
    const session = decision.readings.filter(entry => entry.origin === 'session');
    requireTruth(seal(session.map(entry => entry.row)) ===
      seal(rework.readings.slice(0, session.length)),
    'storage', '返工签发记录没有对应的当次实测证据', 500);
    for (const entry of decision.readings.filter(item => item.origin === 'carry')) {
      const source = batchFile.readings.find(reading => reading.id === entry.row.id);
      requireTruth(source && seal(source) === seal(entry.row),
        'storage', '返工签发引用的原批证据不一致', 500);
    }
  }
  return rework;
}
