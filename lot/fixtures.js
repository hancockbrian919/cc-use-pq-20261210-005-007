export const stamp = '2026-12-10T09:00:00.000Z';
export const witnessed = '2026-12-05T09:30:00.000Z';

export function fixtureRow(unit, metric, overrides = {}) {
  const source = {
    thickness: ['gauge', 1001],
    distortion: ['flat', 27],
    visual: ['lens', 'clear'],
  }[metric];
  return {
    unit, metric, instrument: source[0], value: source[1], at: witnessed,
    analyst: '样件检验组', ...overrides,
  };
}

export function seed(ledger) {
  for (const id of ['P-021', 'P-022']) {
    const units = id === 'P-021' ? ['T1', 'T2', 'T3'] : ['T1', 'T2'];
    for (const unit of units) {
      for (const metric of ['thickness', 'distortion', 'visual']) {
        const wrong = id === 'P-021' && unit === 'T3' && metric === 'thickness';
        const row = fixtureRow(unit, metric, wrong ? { instrument: 'expired', value: 1004 } :
          id === 'P-022' && metric === 'thickness' ? { value: 763 } :
          id === 'P-022' && metric === 'distortion' ? { value: 20 } : {});
        ledger.perform('reading', id, ['fixture', id, unit, metric].join('-'), row);
      }
    }
  }
}
