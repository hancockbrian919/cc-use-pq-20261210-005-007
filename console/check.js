import { el, field, gridTable, link, names, readingValue, select, stages, title, tr } from './ui.js';

function findings(units) {
  const rows = units.flatMap(row => row.findings.map(item => tr({
    'data-sample': row.unit, 'data-metric': item.metric, 'data-finding': item.status,
  }, [row.unit + ' · ' + row.box + ' 箱', names[item.metric], readingValue(item.value), stages[item.status],
    item.id ? '读数 #' + item.id : ''])));
  return el('section', { class: 'card' }, el('h2', {}, '样件核对'),
    gridTable(['样件', '指标', '读数', '核对', '依据'], rows));
}

function signer(info, check, write, report, refresh) {
  const signed = info.number && !info.dirty;
  const options = [['hold', '隔离'], ...(check.state === 'eligible' ? [['release', '放行']] : [])];
  const choice = select('outcome', options, check.state === 'eligible' ? 'release' : 'hold');
  const inspector = el('input', { name: 'inspector', required: true, maxlength: 28 });
  const note = el('input', { name: 'note', required: true, maxlength: 160 });
  const confirm = el('button', { type: 'submit', disabled: !!signed }, '签发结论');
  return el('form', { onsubmit: async event => {
    event.preventDefault();
    confirm.disabled = true;
    try {
      await write('sign', { expected: check.revision, outcome: choice.value, inspector: inspector.value, note: note.value });
      refresh();
    } catch (error) {
      report(error.message, true);
      confirm.disabled = false;
    }
  } }, el('h2', {}, '质量结论'), field('处置结果', choice), field('质量负责人', inspector),
  field('签发说明', note), confirm,
  signed ? el('p', { 'data-signed': info.number }, '本版已有结论 ' + stages[info.outcome] + ' #' + info.number) : null,
  info.number ? link('查阅签发档案', { view: 'archive', id: info.id }) : null);
}

export async function render({ id, read, write, report, refresh }) {
  const [info, check] = await Promise.all([read('details'), read('inspect')]);
  const { coverage } = check;
  const range = Object.entries(check.ranges).map(([metric, bounds]) =>
    names[metric] + ' ' + bounds.min + '–' + bounds.max + ' µm');
  return [title(id + ' 放行核对', info.title + ' · 证据修订 ' + check.revision),
    el('div', { class: 'columns' },
      el('section', { class: 'card', 'data-decision-state': check.state },
        el('h2', {}, stages[check.state]), el('p', {}, '完整样件 ' + coverage.complete + '/' + coverage.minUnits +
          ' · A 箱 ' + coverage.counts.A + ' · B 箱 ' + coverage.counts.B),
        el('p', {}, '每箱至少 ' + coverage.minPerBox + ' 件'),
        el('p', {}, range.join(' · ')),
        el('p', {}, check.blockers.length + ' 项阻断证据')),
      signer(info, check, write, report, refresh)),
    findings(check.units)];
}
