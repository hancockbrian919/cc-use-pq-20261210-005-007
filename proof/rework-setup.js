import { fixtureRow, stamp } from '../lot/fixtures.js';

export const REWORK_BATCH = 'P-023';
export const REWORK_ID = 'RW-P023-01';
export const SOURCE_NUMBER = 1;

// P-023 是 cover（设备罩件）规则：厚度 740–780 µm、翘曲 0–24 µm，4 件分 A/B 箱。
// 原批 12 条读数（T1..T4 × 厚度/翘曲/外观）全部合格，并已放行签发 #1。
const PLAN = [
  ['T1', 'thickness', 'gauge', 760, '2026-12-02T10:00:00.000Z'],
  ['T1', 'distortion', 'flat', 12, '2026-12-02T10:05:00.000Z'],
  ['T1', 'visual', 'lens', 'clear', '2026-12-02T10:09:00.000Z'],
  ['T2', 'thickness', 'gauge', 755, '2026-12-02T10:14:00.000Z'],
  ['T2', 'distortion', 'flat', 10, '2026-12-02T10:19:00.000Z'],
  ['T2', 'visual', 'lens', 'clear', '2026-12-02T10:23:00.000Z'],
  ['T3', 'thickness', 'gauge', 770, '2026-12-02T10:28:00.000Z'],
  ['T3', 'distortion', 'flat', 18, '2026-12-02T10:33:00.000Z'],
  ['T3', 'visual', 'lens', 'clear', '2026-12-02T10:37:00.000Z'],
  ['T4', 'thickness', 'gauge', 765, '2026-12-02T10:42:00.000Z'],
  ['T4', 'distortion', 'flat', 15, '2026-12-02T10:47:00.000Z'],
  ['T4', 'visual', 'lens', 'clear', '2026-12-02T10:51:00.000Z'],
];

export const REWORK_PLAN = [
  { slot: 'T1', process: 'single', surface: '外表面', title: '外表面重新喷涂（单一表面）' },
  { slot: 'T2', process: 'single', surface: '内表面', title: '内表面单面处理（单一表面）' },
  { slot: 'T3', process: 'replaced', serial: 'SN-CV-2612-0317',
    title: '整件更换为新罩件，换件凭证后补' },
  { slot: 'T4', process: 'multi', surface: '两面', title: '两面均重新处理（非单一表面）' },
];

export function seedReleasedCover(ledger) {
  PLAN.forEach(([unit, metric, instrument, value, at], index) => {
    ledger.perform('reading', REWORK_BATCH, 'rw-base-reading-' + (index + 1),
      fixtureRow(unit, metric, { instrument, value, at, analyst: '原批检验组' }));
  });
  const signed = ledger.perform('sign', REWORK_BATCH, 'rw-base-release-1', {
    expected: 12, outcome: 'release', inspector: '周启明',
    note: '四件设备罩件全项合格；材料按本签发号留存备查',
    material: { code: 'AL 6061-T6', heat: 'H2611-08', cert: 'MAT-CERT-20261129-03' },
  });
  return { release: signed.result, at: stamp };
}

// 直接在账册里建好返工单（单元测试与不需要浏览器建单的脚本使用）。
export function createDemoRework(ledger, overrides = {}) {
  return ledger.perform('rework-create', REWORK_BATCH, 'rw-create-demo-1', {
    id: REWORK_ID, number: SOURCE_NUMBER, inspector: '林工',
    reason: '罩件表面返工后按实际工序与实物复核', objects: REWORK_PLAN, ...overrides,
  });
}
