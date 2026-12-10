import { el, field, gridTable, names, select, stages } from './ui.js';

const BOX = { T1: 'A', T2: 'A', T3: 'B', T4: 'B' };
const STATUS = { missing: '未检', pending: '待检', carry: '沿用', measured: '实测', recheck: '须重核',
  pass: '符合', outlier: '超差', uncalibrated: '设备过期' };
const DEVICES = {
  thickness: [['gauge', '桌面测厚仪 · 有效至 2026-12-20']],
  distortion: [['flat', '平面检测台 · 有效至 2026-12-20']],
  visual: [['lens', '目视检验台 · 有效至 2026-12-20']],
};
const parts = key => { const [slot, metric] = key.split(':'); return { slot, metric, box: BOX[slot] ?? '—' }; };

function evidenceText(rw, item) {
  const out = [];
  if (item.c) out.push('沿用原签发 ' + rw.src.l + ' #' + item.c.r + '：' + item.c.v + ' ' + item.c.ins +
    '（同一实物·单一表面·厚度适用）');
  if (item.x) out.push('更正 ' + item.x.id + ' 替代引用 #' + item.x.r + '：' + item.x.why +
    (item.a ? '；同项已有独立 RW #' + item.a.rid + '，不受牵连' : '；引用仍决定签发，须重核'));
  if (item.a) out.push('当次 RW #' + item.a.rid + '：' + item.a.v + ' ' + item.a.ins + ' ' + item.a.by +
    (item.a.stn ? '（' + item.a.stn + '）' : ''));
  if (!out.length) out.push(item.st === 'recheck' ? '原引用被更正，等待重核' : '原测量不适用本实物/工序，必须重做');
  return out.join(' / ');
}

async function detail(ctx) {
  const { read, write, report, refresh, live } = ctx;
  const rw = await read('rework', { rw: ctx.query.get('rw') });
  let targetKey = rw.next?.k ?? rw.items[0].k;
  let instrumentSel, valueInput;
  const targetLine = el('p', { class: 'target-line', 'data-entry-target': targetKey });
  const drawer = el('div', { class: 'stack' });
  function buildTarget(key) {
    targetKey = key;
    const item = rw.items.find(row => row.k === key);
    const { slot, metric, box } = parts(key);
    targetLine.dataset.entryTarget = key;
    targetLine.textContent = '当前录入：' + slot + ' · ' + names[metric] + '（' + box + ' 箱 · 实物 ' + item.p + '）';
    instrumentSel = select('instrument', DEVICES[metric] ?? [], DEVICES[metric]?.[0]?.[0]);
    valueInput = metric === 'visual' ? select('value', [['clear', '无瑕疵'], ['mark', '有瑕疵']], 'clear') :
      el('input', { required: true, type: 'number', min: 0, max: 3000, step: '1' });
    drawer.replaceChildren(field('检测设备', instrumentSel), field('读数', valueInput));
  }
  buildTarget(targetKey);
  const analyst = el('input', { maxlength: 28, required: true });
  const atInput = el('input', { type: 'datetime-local', value: (rw.now ?? rw.at).slice(0, 16), required: true });
  const registerBtn = el('button', { type: 'submit', 'data-rework-register': '' }, '登记本次检测');
  const entryForm = el('form', { class: 'card entry-form', 'data-entry-form': '', onsubmit: async event => {
    event.preventDefault();
    registerBtn.disabled = true;
    const { metric } = parts(targetKey);
    try {
      await write('rework-reading', { rw: rw.id, expected: rw.rev, key: targetKey,
        instrument: instrumentSel.value, at: new Date(atInput.value + 'Z').toISOString(),
        value: metric === 'visual' ? valueInput.value : Number(valueInput.value), analyst: analyst.value });
      await refresh();
    } catch (error) { report(error.message, true); registerBtn.disabled = false; }
  } }, el('h2', {}, '当次检测录入'), targetLine, drawer,
    field('检验员', analyst), field('检测时间（UTC）', atInput), registerBtn);
  function startItem(key) { buildTarget(key); entryForm.scrollIntoView({ block: 'start' }); valueInput?.focus?.(); }

  const next = rw.next ? parts(rw.next.k) : null;
  const nextBanner = rw.next ? el('section', { class: 'card next-action', 'data-rework-ready': '',
    'data-next-action': rw.next.k },
    el('p', { class: 'next-kicker' }, '窄屏直达 · 先办第一项'),
    el('h2', {}, '第一项可办：' + next.slot + ' · ' + names[next.metric] + '（' + (STATUS[rw.next.z] ?? rw.next.z) + '）'),
    el('p', {}, '沿用项目已带有效依据；先办这一项，再按项目核对实物归属。'),
    el('button', { type: 'button', 'data-start-next': '', onclick: () => startItem(rw.next.k) },
      '开始办理 ' + next.slot + ' · ' + names[next.metric])) :
    el('section', { class: 'card good', 'data-rework-ready': '', 'data-next-action': 'done' },
      el('h2', {}, rw.rel ? '返工已签发' : '全部项目证据齐备，可签发返工'),
      rw.rel ? el('p', { class: 'hash', 'data-rw-digest': rw.rel.d }, rw.rel.d) : null);

  const workbenchSlot = el('div', { 'data-workbench-slot': '' },
    el('button', { type: 'button', class: 'card workbench-open', 'data-workbench-open': '', onclick: async event => {
      event.currentTarget.disabled = true;
      const module = await import('./rework-workbench.js');
      if (!live()) return;
      workbenchSlot.replaceChildren(module.mount({ read, write, report, rwId: rw.id, refresh }));
    } }, '打开实物核查、换件凭证与签发面板'));

  const traceSlot = el('section', { class: 'card', 'data-trace-slot': '' },
    el('h2', {}, '新旧凭据追溯'),
    el('p', { class: 'secondary' }, '按同名样件号位（如 T3）或同号读数（如 1）检索，项目内并列原批证据与当次实测及实物归属。'),
    el('button', { type: 'button', 'data-trace-open': '', onclick: async event => {
      event.currentTarget.disabled = true;
      const module = await import('./rework-trace.js');
      traceSlot.append(module.mount({ read, rwId: rw.id, report }));
    } }, '打开凭据追溯'));

  const rows = rw.items.map(item => {
    const { slot, metric, box } = parts(item.k);
    const attrs = { 'data-item-card': item.k, 'data-item-state': item.st, 'data-item-status': item.z,
      'data-physical': item.p };
    if (item.c) attrs['data-basis-reading'] = item.c.r;
    if (item.x) attrs['data-correction'] = item.x.id;
    if (item.a) { attrs['data-rw-reading'] = item.a.rid; if (item.a.stn) attrs['data-station'] = item.a.stn; }
    const action = item.z !== 'pass' && !rw.rel ? el('button', { type: 'button', class: 'item-action',
      'data-item-action': item.k, onclick: () => startItem(item.k) }, item.st === 'recheck' ? '重核此项' : '办理此项') : '—';
    return el('tr', attrs,
      el('td', {}, slot + ' · ' + names[metric] + ' · ' + box + ' 箱'),
      el('td', {}, el('code', {}, item.p)),
      el('td', {}, el('span', { class: 'badge badge-' + item.z, 'data-badge': item.z },
        item.st === 'carry' ? '沿用' : STATUS[item.z] ?? item.z)),
      el('td', { class: 'evidence-cell' }, evidenceText(rw, item)),
      el('td', {}, action));
  });
  const itemsSection = el('section', { class: 'card', 'data-items': rw.items.length,
    'data-objects-checked': rw.eval.oo },
    el('h2', {}, '返工项目（沿用 ' + rw.items.filter(i => i.c).length + ' · 当次 ' +
      rw.items.filter(i => i.a).length + ' · 待办 ' + (rw.eval.total - rw.eval.ok) + '）'),
    gridTable(['项目', '确认实物', '核对', '依据与归属', '操作'], rows));

  const header = el('section', { class: 'card rework-header', 'data-rw-page': rw.id, 'data-rw-id': rw.id },
    el('div', { class: 'line header-tools' },
      el('h1', {}, '返工单 ' + rw.id),
      el('button', { type: 'button', class: 'refresh-btn', 'data-refresh': '', onclick: () => void refresh() }, '重新核对')),
    el('p', {}, '原签发 ' + rw.src.l + ' · ' + stages[rw.src.o] + ' · ' + rw.by + ' · 建立于 ' + rw.at),
    el('p', { class: 'material-line', 'data-material': rw.src.m ?? '' }, '原签发确认材料：' + (rw.src.m ?? '未登记')),
    el('p', { class: 'secondary' }, '返工原因：' + rw.why),
    rw.rel ? el('p', { class: 'good', 'data-rw-signed': rw.id },
      '返工已签发 ' + stages[rw.rel.out] + ' · ' + rw.rel.by + ' · ' + rw.rel.at) : null);

  return [header, nextBanner, entryForm, itemsSection, workbenchSlot, traceSlot];
}

export async function render(ctx) {
  if (ctx.query.get('new') || !ctx.query.get('rw')) {
    const studio = await import('./rework-studio.js');
    return studio.render(ctx);
  }
  return detail(ctx);
}
