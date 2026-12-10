import { el, field, gridTable, names, readingValue, select, stages, title, tr } from './ui.js';

function history(rows) {
  const changed = new Set(rows.flatMap(row => row.replaces ? [row.replaces] : []));
  return el('section', { class: 'card', 'data-readings': rows.length },
    el('h2', {}, '检测历史'), gridTable(['编号', '样件', '指标', '值', '证据'],
      rows.toReversed().map(row => tr({ 'data-reading': row.id },
        [row.id, row.unit, names[row.metric], readingValue(row.value),
          [changed.has(row.id) ? '已替代' : row.valid ? '有效设备' : stages.uncalibrated,
           row.replaces ? '替代 #' + row.replaces : ''].filter(Boolean).join(' · ')]))));
}

function defaults(now) {
  return now.slice(0, 16);
}

export async function render({ id, read, write, report, refresh, query, open }) {
  const [info, stored] = await Promise.all([read('details'), read('history')]);
  const unit = select('unit', info.units.map(row => [row.id, row.id + ' · ' + row.box + ' 箱']), query.get('unit'));
  const metric = select('metric', Object.entries(names), query.get('metric'));
  const drawer = el('div', { class: 'stack' });
  const analyst = el('input', { maxlength: 28, required: true });
  const at = el('input', { type: 'datetime-local', value: defaults(info.now), required: true });
  const confirm = el('button', { type: 'submit' }, '登记检测');
  const toggle = el('input', { type: 'checkbox' });
  let input, instrument, reason, prior, correcting = false;
  toggle.addEventListener('change', () => {
    correcting = toggle.checked;
    reform();
  });
  function reform() {
    prior = stored.readings.findLast(row => row.unit === unit.value && row.metric === metric.value);
    const devices = Object.entries(info.instruments).filter(([, device]) => device.metric === metric.value);
    instrument = select('instrument', devices.map(([key, device]) =>
      [key, device.name + ' · 有效至 ' + device.until]));
    input = metric.value === 'visual' ? select('value', [['clear', '无瑕疵'], ['mark', '有瑕疵']]) :
      el('input', { required: true, type: 'number', min: 0, max: 3000 });
    reason = el('input', { maxlength: 120, required: !!prior && (!prior.valid || correcting) });
    const canCorrect = !!prior?.valid;
    if (!canCorrect) {
      correcting = false;
      toggle.checked = false;
    }
    confirm.disabled = canCorrect && !correcting;
    drawer.replaceChildren(field('检测设备', instrument), field('读数', input),
      prior ? el('p', { 'data-replaces': prior.id }, prior.valid ?
        (correcting ? '将更正当前读数 #' + prior.id : '当前读数已有效，可返回核对结果。') :
        '将复测原读数 #' + prior.id) : null,
      canCorrect ? field('登记更正', toggle) : null,
      ...(prior && (!prior.valid || correcting) ?
        [field(correcting ? '更正说明' : '复测依据', reason)] : []));
  }
  unit.addEventListener('change', reform);
  metric.addEventListener('change', reform);
  reform();
  const form = el('form', { onsubmit: async event => {
    event.preventDefault();
    confirm.disabled = true;
    const u = unit.value, m = metric.value;
    try {
      await write(correcting && prior?.valid ? 'correct' : 'reading', {
        unit: u, metric: m, instrument: instrument.value, analyst: analyst.value,
        at: new Date(at.value + 'Z').toISOString(), value: m === 'visual' ? input.value : Number(input.value),
        replaces: prior?.id ?? null, reason: reason.value,
      });
      if (unit.isConnected && (query.get('unit') !== u || query.get('metric') !== m)) open({ view: 'input', id, unit: u, metric: m });
      else refresh();
    } catch (error) {
      report(error.message, true);
      confirm.disabled = !!prior?.valid && !correcting;
    }
  } }, el('h2', {}, '填写读数'), el('div', { class: 'pair' }, field('样件', unit), field('检测项目', metric)),
  drawer, field('检验员', analyst), field('检测时间（UTC）', at), confirm);
  return [title(id + ' 检测录入', '失准读数需保留，并通过有效设备复测。'),
    el('div', { class: 'columns' }, form, history(stored.readings))];
}
