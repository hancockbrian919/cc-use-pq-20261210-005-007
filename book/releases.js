import { createHash } from 'node:crypto';
import { qualify } from '../qualification/judge.js';
import { hashable, requireTruth, str } from '../qualification/values.js';

export function seal(value) {
  return createHash('sha256').update(JSON.stringify(hashable(value))).digest('hex');
}

function materialOf(raw) {
  requireTruth(raw && typeof raw === 'object' && !Array.isArray(raw), 'material', '材料信息须为对象');
  const clean = {};
  for (const [key, label] of [['code', '材料牌号'], ['heat', '炉批号'], ['cert', '质证书号'], ['note', '材料说明']]) {
    if (raw[key] != null && String(raw[key]).trim()) clean[key] = str(raw[key], 48, label);
  }
  requireTruth(Object.keys(clean).length > 0, 'material', '至少登记一项原批确认材料');
  return clean;
}

export function sign(info, file, raw, at) {
  requireTruth(raw.expected === file.revision, 'stale', '检验证据已变化，必须重新核对', 409,
    { revision: file.revision });
  requireTruth(['release', 'hold'].includes(raw.outcome), 'outcome', '请选择放行或隔离');
  requireTruth(file.decisions.at(-1)?.evidenceRevision !== file.revision, 'signed', '此版证据已有结论', 409);
  const evaluation = qualify(info, file);
  if (raw.outcome === 'release') {
    requireTruth(evaluation.state === 'eligible', 'blocked', '覆盖或试验结果不符合放行要求', 422,
      { state: evaluation.state, blockers: evaluation.blockers, coverage: evaluation.coverage });
  }
  const payload = {
    batch: info.id, number: file.decisions.length + 1, evidenceRevision: file.revision, at,
    outcome: raw.outcome, inspector: str(raw.inspector, 28, '质量负责人'), note: str(raw.note, 160, '签发说明'),
    material: raw.material == null ? null : materialOf(raw.material),
    evaluation, readings: structuredClone(file.readings),
  };
  const decision = { ...payload, digest: seal(payload) };
  file.decisions.push(decision);
  return decision;
}

export function cert(decision) {
  const { digest, ...payload } = decision;
  requireTruth(seal(payload) === digest, 'storage', '历史结论与证据校验值不一致', 500);
  return decision;
}

export function decisionAt(file, number) {
  const found = file.decisions[number - 1];
  requireTruth(found && found.number === number, 'decision', '未找到该签发记录', 404);
  return cert(found);
}

export function summaries(file) {
  return file.decisions.map(({ number, evidenceRevision, outcome, at, digest }) =>
    ({ number, evidenceRevision, outcome, at, digest })).toReversed();
}

export function changes(before, after) {
  requireTruth(before.number < after.number, 'order', '对照应从较早的结论开始');
  const key = (unit, metric) => unit + ':' + metric;
  const left = new Map(before.evaluation.units.flatMap(row => row.findings.map(f =>
    [key(row.unit, f.metric), f])));
  const observations = after.evaluation.units.flatMap(row => row.findings.flatMap(f => {
    const prior = left.get(key(row.unit, f.metric));
    return f.id !== prior?.id || f.status !== prior.status ?
      [{ unit: row.unit, metric: f.metric, prior, current: f }] : [];
  }));
  return {
    from: before.number, to: after.number, outcomeChanged: before.outcome !== after.outcome,
    coverageBefore: before.evaluation.coverage, coverageAfter: after.evaluation.coverage, observations,
  };
}

function delimited(value) {
  if (value == null) return '';
  const s = String(value);
  const clean = typeof value === 'string' && /^\s*[=+@-]/u.test(s) ? "'" + s : s;
  return /[,\r\n"]/u.test(clean) ? '"' + clean.replaceAll('"', '""') + '"' : clean;
}

export function certificate(decision) {
  const headings = ['批次', '签发号', '结论', '样件', '箱', '试验', '读数编号', '值', '设备',
    '有效设备', '检测时间 UTC', '是否有效裁决读数', '替代读数', '复测依据', '签发说明'];
  const active = new Set(decision.evaluation.units.flatMap(unit => unit.findings.map(row => row.id)));
  const rows = decision.readings.map(row => [decision.batch, decision.number, decision.outcome,
    row.unit, row.box, row.metric, row.id, row.value, row.instrument, row.valid ? '是' : '否', row.at,
    active.has(row.id) ? '是' : '否', row.replaces, row.reason, decision.note]);
  if (!rows.length) rows.push([decision.batch, decision.number, decision.outcome,
    '', '', '', '', '', '', '', '', '', '', '', decision.note]);
  return [headings, ...rows].map(row => row.map(delimited).join(',')).join('\r\n') + '\r\n';
}
