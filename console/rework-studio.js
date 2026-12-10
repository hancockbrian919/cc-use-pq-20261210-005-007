import { el, field, link, select, stages, title } from './ui.js';

function listView({ id, read, open }) {
  return read('reworks').then(result => {
    const rows = result.rows;
    const cards = rows.length ? rows.map(row => el('article', { class: 'card', 'data-rework-row': row.id },
      el('h2', {}, row.id + ' · 原签发 #' + row.sourceNumber),
      el('p', {}, '建立 ' + row.createdAt + ' · ' + row.createdBy),
      el('p', {}, row.reason),
      el('p', {}, '沿用 ' + row.carried + ' / ' + row.items + ' 项 · ' +
        (row.released ? '已签发' + stages[row.outcome] : '在办')),
      link('打开返工单 ' + row.id, { view: 'rework', id, rw: row.id }))) :
      el('p', {}, '该批次还没有返工单。');
    return [title('返工工位', '设备罩件返工：从原放行签发建立，按实际工序与实物核对证据。'),
      el('section', { class: 'card', 'data-rework-list': rows.length },
        el('div', { class: 'line' }, link('从原签发创建返工', { view: 'rework', id, new: '1' }))),
      el('section', { class: 'tiles' }, Array.isArray(cards) ? cards : [cards])];
  });
}

function createView(ctx) {
  const { id, read, write, open, report, query } = ctx;
  return Promise.all([read('details'), read('archive')]).then(([info, archive]) => {
    if (info.profile !== 'cover') {
      return [title('返工工位', info.title + ' 的产品规则不是设备罩件，不提供返工建单。'),
        link('返回批次目录', {})];
    }
    const releases = archive.records.filter(row => row.outcome === 'release');
    const requested = query.get('number');
    const initial = releases.some(row => String(row.number) === requested) ? requested :
      releases[0] ? String(releases[0].number) : '';
    const source = select('source-number', releases.map(row => [String(row.number),
      '签发 #' + row.number + ' · ' + row.at]), initial);
    const materialBox = el('p', { class: 'material-line', 'data-source-material': '' }, '选择原签发后读取当时确认的材料。');
    async function loadMaterial() {
      if (!source.value) return;
      try {
        const decision = await read('decision', { number: source.value });
        const m = decision.material;
        materialBox.dataset.sourceMaterial = m ? JSON.stringify(m) : 'none';
        materialBox.textContent = '原签发 #' + decision.number + ' 当时确认材料：' +
          (m ? ['code', 'heat', 'cert', 'note'].map(key => m[key]).filter(Boolean).join(' · ') : '未登记');
      } catch (error) { report(error.message, true); }
    }
    source.addEventListener('change', () => void loadMaterial());
    void loadMaterial();

    const processRows = info.units.map(unit => {
      const process = select('process-' + unit.id, [
        ['single', '仅单一表面处理（同一实物）'],
        ['multi', '多表面或整体处理（同一实物）'],
        ['replaced', '整件更换（新实物，凭证后补亦可）'],
      ], unit.id === 'T3' ? 'replaced' : unit.id === 'T4' ? 'multi' : 'single');
      process.setAttribute('aria-label', '工序 ' + unit.id);
      const serial = el('input', { maxlength: 40, placeholder: '更换件编号，如 SN-CV-2612-0317',
        'data-serial': unit.id, 'aria-label': '更换件编号 ' + unit.id });
      const serialField = field('更换件编号 ' + unit.id + '（仅更换）', serial);
      function syncSerial() { serialField.style.display = process.value === 'replaced' ? '' : 'none'; }
      process.addEventListener('change', syncSerial);
      syncSerial();
      return el('div', { class: 'object-plan', 'data-plan-slot': unit.id },
        el('p', {}, el('strong', {}, unit.id + ' · ' + unit.box + ' 箱')),
        field('实际工序 ' + unit.id, process), serialField);
    });

    const inspector = el('input', { maxlength: 28, required: true });
    const reason = el('textarea', { rows: 2, maxlength: 160, required: true, placeholder: '如：罩件表面返工后按实际工序复核' });
    const submit = el('button', { type: 'submit', 'data-rework-create-submit': '' }, '创建返工单');
    const form = el('form', { class: 'card', 'data-rework-create': '', onsubmit: async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        const objects = info.units.map((unit, index) => {
          const plan = processRows[index];
          const process = plan.querySelector('select').value;
          const serialInput = plan.querySelector('input[data-serial]');
          return { slot: unit.id, process, ...(process === 'replaced' ? { serial: serialInput.value } : {}) };
        });
        const result = await write('rework-create', { number: Number(source.value), inspector: inspector.value,
          reason: reason.value, objects });
        open({ view: 'rework', id, rw: result.result.id });
      } catch (error) {
        report(error.message, true);
        submit.disabled = false;
      }
    } }, el('h2', {}, '从原放行签发创建返工'),
      el('p', { class: 'secondary' }, '原签发号用于读取该批当时确认的材料；厚度沿用只对同一实物的单一表面工序成立。'),
      field('原签发号', source), materialBox,
      el('section', { class: 'stack', 'data-plan': info.units.length }, ...processRows),
      field('返工经办人', inspector), field('返工原因', reason), submit);
    return [title(id + ' 返工建单', info.title), form];
  });
}

export function render(ctx) {
  return ctx.query.get('new') ? createView(ctx) : listView(ctx);
}
