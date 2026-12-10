import { requireTruth } from '../qualification/values.js';

export function evidence(decision, id, file = null) {
  const entry = decision.readings.find(row => row.id === id);
  requireTruth(entry, 'reading', '签发时没有这条读数', 404);
  const active = decision.evaluation.units.find(row => row.unit === entry.unit).findings
    .find(row => row.metric === entry.metric);
  const before = entry.replaces ? decision.readings.find(row => row.id === entry.replaces) : null;
  const after = decision.readings.find(row => row.replaces === id) ?? null;
  const correction = file?.corrections?.find(row => row.readingId === id) ?? null;
  return {
    number: decision.number,
    evidenceRevision: decision.evidenceRevision,
    batch: decision.batch,
    digest: decision.digest,
    entry,
    prior: before,
    replacement: after,
    correction,
    applied: active.id === id,
    finding: active.status,
  };
}
