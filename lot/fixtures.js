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

// 返工演练账册：设备罩件 P-026 已放行，现场从原签发创建返工。
// T1/T2/T4 表面处理（沿用原批厚度证据），T3 已更换等待换件凭证。
// T1 厚度已由另一工位独立检完；T3 在凭证送达前有一条先登记的厚度读数；
// 原批经办人随后更正了 T1、T4 被返工引用的厚度读数。
export function seedRework(ledger) {
  const id = 'P-026';
  const at = '2026-12-04T09:00:00.000Z';
  for (const unit of ['T1', 'T2', 'T3', 'T4']) {
    for (const metric of ['thickness', 'distortion', 'visual']) {
      const value = metric === 'thickness' ? 760 : metric === 'distortion' ? 20 : 'clear';
      ledger.perform('reading', id, ['fixture', id, unit, metric].join('-'),
        fixtureRow(unit, metric, { value, at }));
    }
  }
  ledger.perform('sign', id, 'fixture-release-26',
    { expected: 12, outcome: 'release', inspector: '纪工', note: '首批放行' });
  ledger.perform('rework-open', id, 'fixture-rework-26', { source: 1, by: '现场工程师', units: [
    { unit: 'T1', handling: 'surface' },
    { unit: 'T2', handling: 'surface' },
    { unit: 'T3', handling: 'replaced' },
    { unit: 'T4', handling: 'surface' },
  ] });
  const rework = 'P-026-R1';
  ledger.perform('rework-reading', rework, 'fixture-rw-independent', { unit: 'T1', metric: 'thickness',
    instrument: 'gauge', value: 762, at: '2026-12-07T10:00:00.000Z', analyst: '独立检验组', replaces: null });
  ledger.perform('rework-reading', rework, 'fixture-rw-early', { unit: 'T3', metric: 'thickness',
    instrument: 'gauge', value: 770, at: '2026-12-07T11:00:00.000Z', analyst: '何工', replaces: null });
  ledger.perform('correct', id, 'fixture-correct-t1', { unit: 'T1', metric: 'thickness',
    instrument: 'gauge', value: 761, at: '2026-12-08T08:30:00.000Z', analyst: '原批经办',
    replaces: 1, reason: '留样复测，修正原记录' });
  ledger.perform('correct', id, 'fixture-correct-t4', { unit: 'T4', metric: 'thickness',
    instrument: 'gauge', value: 759, at: '2026-12-08T08:40:00.000Z', analyst: '原批经办',
    replaces: 10, reason: '留样复测，修正原记录' });
}
