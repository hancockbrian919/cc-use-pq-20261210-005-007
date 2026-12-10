import { checks, profiles, sampleBox } from '../lot/catalog.js';
import { currentReadings } from './readings.js';

function stateOf(reading, spec, metric) {
  if (!reading) return 'missing';
  if (!reading.valid) return 'uncalibrated';
  const good = metric === 'visual' ? reading.value === 'clear' :
    reading.value >= spec[metric].min && reading.value <= spec[metric].max;
  return good ? 'pass' : 'outlier';
}

export function qualify(info, file) {
  const spec = profiles[info.profile];
  const active = currentReadings(file);
  const counts = { A: 0, B: 0 };
  const blockers = [];
  const units = spec.units.map(unit => {
    const box = sampleBox(unit);
    const findings = Object.keys(checks).map(metric => {
      const reading = active.get(unit + ':' + metric);
      const status = stateOf(reading, spec, metric);
      if (reading && status !== 'pass') blockers.push({ unit, metric, status, id: reading.id });
      return { metric, status, id: reading?.id ?? null, value: reading?.value ?? null };
    });
    const complete = findings.every(row => row.status === 'pass');
    if (complete) counts[box]++;
    return { unit, box, complete, findings };
  });
  const complete = counts.A + counts.B;
  const missingBoxes = Object.keys(counts).filter(box => counts[box] < spec.minPerBox);
  const coverage = { complete, minUnits: spec.minUnits, counts, minPerBox: spec.minPerBox, missingBoxes };
  const state = blockers.length ? 'blocked' :
    complete >= spec.minUnits && !missingBoxes.length ? 'eligible' : 'incomplete';
  return { revision: file.revision, state, coverage, units, blockers,
    ranges: { thickness: spec.thickness, distortion: spec.distortion } };
}

export function distribution(check, metric) {
  const points = check.units.flatMap(unit => unit.findings.filter(row => row.metric === metric && row.id !== null)
    .map(row => ({ unit: unit.unit, box: unit.box, id: row.id, state: row.status, value: row.value })));
  return { revision: check.revision, metric, range: check.ranges[metric], points };
}
