export const profiles = Object.freeze({
  bracket: Object.freeze({ title: '轻型装配支架', units: ['T1', 'T2', 'T3', 'T4'],
    thickness: { min: 980, max: 1020 }, distortion: { min: 0, max: 35 }, minUnits: 3, minPerBox: 1 }),
  cover: Object.freeze({ title: '设备罩件', units: ['T1', 'T2', 'T3', 'T4'],
    thickness: { min: 740, max: 780 }, distortion: { min: 0, max: 24 }, minUnits: 4, minPerBox: 2 }),
});
export const checks = Object.freeze({
  thickness: { label: '厚度', unit: 'µm' },
  distortion: { label: '翘曲', unit: 'µm' },
  visual: { label: '外观', unit: '' },
});
const batchRows = [
  ['P-021', 'bracket', '甲线', '北侧加工组', '2026-12-01'],
  ['P-022', 'cover', '乙线', '南侧加工组', '2026-12-01'],
  ['P-023', 'cover', '甲线', '北侧加工组', '2026-12-02'],
  ['P-024', 'bracket', '丙线', '曲面试制组', '2026-12-02'],
  ['P-025', 'bracket', '乙线', '南侧加工组', '2026-12-03'],
  ['P-026', 'cover', '丙线', '曲面试制组', '2026-12-03'],
  ['P-027', 'bracket', '甲线', '曲面试制组', '2026-12-04'],
  ['P-028', 'cover', '乙线', '北侧加工组', '2026-12-04'],
];
const boxes = { T1: 'A', T2: 'A', T3: 'B', T4: 'B' };
const lots = new Map(batchRows.map(([id, profile, line, team, date]) => [id,
  Object.freeze({ id, profile, line, team, date, title: profiles[profile].title })]));

export function lot(id) {
  return lots.get(id);
}

export function sampleBox(unit) {
  return boxes[unit];
}

export function overview(query, line, offset, limit, summary) {
  const id = query.trim().normalize('NFC').toUpperCase();
  const filtered = [...lots.values()].filter(row => !line || row.line === line)
    .filter(row => !id || [row.id, row.title, row.team].some(value => value.includes(id)));
  return { total: filtered.length, offset, limit, rows: filtered.slice(offset, offset + limit)
    .map(row => ({ ...row, ...summary(row) })) };
}

export function details(id) {
  const current = lot(id);
  if (!current) return null;
  const spec = profiles[current.profile];
  return { ...current, units: spec.units.map(unit => ({ id: unit, box: sampleBox(unit) })), checks };
}
