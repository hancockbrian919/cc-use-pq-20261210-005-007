import { checks, profiles, sampleBox } from '../lot/catalog.js';
import { captureAs, currentReadings, retestBasis } from './readings.js';
import { date, requireTruth, str } from './values.js';

export const handling = Object.freeze({ surface: '表面处理', replaced: '已更换' });
const actionable = new Set(['missing', 'corrected', 'voucher', 'olditem', 'uncalibrated']);

function conform(spec, metric, value) {
  return metric === 'visual' ? value === 'clear' : value >= spec[metric].min && value <= spec[metric].max;
}

function stateOf(spec, metric, reading) {
  if (!reading.valid) return 'uncalibrated';
  return conform(spec, metric, reading.value) ? 'pass' : 'outlier';
}

// 实物归属：表面处理的样件始终是原实物；更换样件按换件凭证时间划分新旧实物。
export function itemFor(plan, reading) {
  if (plan.handling === 'surface') return 'original';
  if (!plan.voucher) return null;
  return reading.at > plan.voucher.at ? 'replacement' : 'original';
}

function findingFor(spec, plan, metric, own, original) {
  const carried = plan.carry[metric];
  if (own) {
    const item = itemFor(plan, own);
    if (item !== null && item === (plan.handling === 'surface' ? 'original' : 'replacement')) {
      return { metric, status: stateOf(spec, metric, own), basis: 'session', id: own.id, item };
    }
    return { metric, status: plan.voucher ? 'olditem' : 'voucher', basis: 'session', id: own.id, item };
  }
  if (carried != null) {
    const current = original.get(plan.unit + ':' + metric);
    if (current && current.id === carried) {
      return { metric, status: stateOf(spec, metric, current), basis: 'carry', id: carried, item: 'original' };
    }
    return { metric, status: 'corrected', basis: 'carry', id: carried,
      supersededBy: current?.id ?? null, item: 'original' };
  }
  return { metric, status: 'missing', basis: null, id: null,
    item: plan.handling === 'surface' ? 'original' : 'replacement' };
}

export function qualifyRework(info, rework, batchFile) {
  const spec = profiles[info.profile];
  const original = currentReadings(batchFile);
  const session = currentReadings(rework);
  const blockers = [];
  const units = rework.units.map(plan => {
    const findings = Object.keys(checks).map(metric =>
      findingFor(spec, plan, metric, session.get(plan.unit + ':' + metric), original));
    for (const finding of findings) {
      if (finding.status === 'outlier' || finding.status === 'uncalibrated') {
        blockers.push({ unit: plan.unit, metric: finding.metric, status: finding.status, id: finding.id });
      }
    }
    return { unit: plan.unit, box: sampleBox(plan.unit), handling: plan.handling,
      item: plan.handling === 'surface' ? 'original' : 'replacement', voucher: plan.voucher ?? null,
      complete: findings.every(finding => finding.status === 'pass'), findings };
  });
  const complete = units.filter(row => row.complete).length;
  const state = blockers.length ? 'blocked' : complete === units.length ? 'eligible' : 'incomplete';
  let next = null;
  for (const row of units) {
    const found = row.findings.find(finding => actionable.has(finding.status));
    if (found) {
      next = { unit: row.unit, metric: found.metric };
      break;
    }
  }
  return { revision: rework.revision, state, complete, total: units.length, units, blockers, next,
    ranges: { thickness: spec.thickness, distortion: spec.distortion } };
}

export function pendingList(check) {
  return check.units.flatMap(row => row.findings
    .filter(finding => actionable.has(finding.status))
    .map(finding => ({ unit: row.unit, metric: finding.metric })));
}

// 返工工序安排：逐样件登记表面处理或已更换。表面处理沿用原签发确认的厚度证据。
export function planUnits(info, decision, raw) {
  const spec = profiles[info.profile];
  requireTruth(Array.isArray(raw.units) && raw.units.length === spec.units.length,
    'plan', '返工须逐样件登记工序并覆盖批内全部样件', 422);
  const seen = new Set();
  return raw.units.map(row => {
    requireTruth(row && typeof row === 'object' && spec.units.includes(row.unit) && !seen.has(row.unit),
      'plan', '样件工序安排重复或越界', 422);
    seen.add(row.unit);
    requireTruth(Object.hasOwn(handling, row.handling), 'plan', '工序须为表面处理或已更换', 422);
    const carry = {};
    if (row.handling === 'surface') {
      const finding = decision.evaluation.units.find(unit => unit.unit === row.unit)
        .findings.find(item => item.metric === 'thickness');
      requireTruth(finding && finding.id !== null, 'plan', '原签发缺少可沿用的厚度证据', 422);
      carry.thickness = finding.id;
    }
    return { unit: row.unit, handling: row.handling, carry, voucher: null };
  });
}

// 返工当次检测：更换样件在换件凭证之后实测新件时，允许接替仍有效的旧件读数。
export function captureRework(info, rework, raw, recordedAt) {
  const plan = rework.units.find(row => row.unit === raw.unit);
  requireTruth(plan, 'unit', '样件不属于本次返工', 404);
  return captureAs(info, rework, raw, recordedAt, (previous, details, input) => {
    if (previous.valid && plan.handling === 'replaced' && plan.voucher &&
        previous.at <= plan.voucher.at && details.at > plan.voucher.at) {
      requireTruth(input.replaces === previous.id, 'retest', '请明确选择当前读数作为换件实测依据', 409);
      return { replaces: previous.id, reason: str(input.reason, 120, '换件实测依据') };
    }
    return retestBasis(previous, details, input);
  });
}

export function registerVoucher(info, rework, raw, recordedAt) {
  const plan = rework.units.find(row => row.unit === raw.unit);
  requireTruth(plan, 'unit', '样件不属于本次返工', 404);
  requireTruth(plan.handling === 'replaced', 'voucher', '该样件未按更换办理', 409);
  requireTruth(!plan.voucher, 'voucher', '该样件已有换件凭证', 409);
  const at = date(raw.at);
  requireTruth(at >= Date.parse(info.date) && at <= date(recordedAt),
    'time', '更换时间应在批次开始后、入账前');
  plan.voucher = { code: str(raw.code, 40, '凭证编号'), at: raw.at, by: str(raw.by, 28, '经办人'),
    recordedAt };
  return plan.voucher;
}

export function voucherCount(rework) {
  return rework.units.filter(row => row.voucher).length;
}

export function syncRevision(rework) {
  rework.revision = rework.readings.length + voucherCount(rework);
  return rework.revision;
}
