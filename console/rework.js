import { el, field, link, names, select, title } from './ui.js';

export const reworkText = {
  handling: { surface: '表面处理', replaced: '已更换' },
  item: { original: '原实物', replacement: '更换件' },
  state: { eligible: '可签发放行', incomplete: '项目未核完', blocked: '有阻断证据' },
};
export const metrics = ['thickness', 'distortion', 'visual'];

export async function render({ id, read, write, report, refresh, open }) {
  const status = await read('rework');
  const banner = el('section', { class: 'card' });
  const extras = el('div', { class: 'stack' });
  const hooks = [];

  const unit = select('unit', status.units.map(row => [row.unit, row.unit + ' · ' + row.box + ' 箱']),
    status.next?.unit);
  const metric = select('metric', metrics.map(key => [key, names[key]]), status.next?.metric);
  const analyst = el('input', { maxlength: 28, required: true });
  const at = el('input', { type: 'datetime-local', value: status.now.slice(0, 16), required: true });
  const confirm = el('button', { type: 'submit' }, '登记检测');
  const drawer = el('div', { class: 'stack' });
  let instrument, input, reason, mode = 'fresh';

  function finding() {
    return status.units.find(row => row.unit === unit.value)
      .findings.find(row => row.metric === metric.value);
  }

  function reform() {
    const current = finding();
    instrument = select('instrument', Object.entries(status.instruments)
      .filter(([, device]) => device.metric === metric.value)
      .map(([key, device]) => [key, device.name + ' · 有效至 ' + device.until]));
    input = metric.value === 'visual' ? select('value', [['clear', '无瑕疵'], ['mark', '有瑕疵']]) :
      el('input', { required: true, type: 'number', min: 0, max: 3000 });
    reason = el('input', { maxlength: 120 });
    mode = current.status === 'uncalibrated' ? 'retest' : current.status === 'olditem' ? 'replace' : 'fresh';
    const blocked = ['pass', 'outlier', 'voucher'].includes(current.status);
    reason.required = mode !== 'fresh';
    confirm.disabled = blocked;
    drawer.replaceChildren(field('检测设备', instrument), field('读数', input),
      current.basis === 'session' && current.id !== null ?
        el('p', { 'data-prior': current.id }, priorNote(current)) : null,
      current.status === 'corrected' ? el('p', { 'data-corrected': current.id },
        '原批读数 #' + current.id + ' 已被 #' + current.supersededBy + ' 更正，须重新检测。') : null,
      mode !== 'fresh' ? field('实测依据', reason) : null,
      blocked ? el('p', {}, blockedNote(current)) : null);
  }

  function priorNote(current) {
    if (current.status === 'uncalibrated') return '当次读数 #' + current.id + ' 设备超出有效期，将复测接替。';
    if (current.status === 'olditem') return '当次读数 #' + current.id + ' 归属原实物，将实测更换件接替。';
    return '当次读数 #' + current.id + ' 已登记。';
  }

  function blockedNote(current) {
    if (current.status === 'pass') return '该项目已符合，无需登记。';
    if (current.status === 'voucher') return '已有当次读数，等待换件凭证核对实物归属。';
    return '该项目超差，构成阻断证据。';
  }

  function paintBanner() {
    banner.dataset.state = status.state;
    banner.replaceChildren(el('h2', {}, reworkText.state[status.state]),
      el('p', {}, '完整样件 ' + status.complete + '/' + status.total + ' · 证据修订 ' + status.revision),
      status.next ? el('p', { 'data-next': status.next.unit + ':' + status.next.metric },
        '下一项可办：' + status.next.unit + ' · ' + names[status.next.metric]) :
        el('p', { 'data-next': '' }, '没有待办项目。'));
  }

  function applyChange(result, revision) {
    status.revision = revision;
    const row = status.units.find(item => item.unit === result.unit);
    if (result.voucher) {
      row.voucher = result.voucher;
      row.attributed = result.attributed;
      row.findings = result.findings;
    } else {
      row.findings[row.findings.findIndex(item => item.metric === result.finding.metric)] = result.finding;
    }
    row.complete = row.findings.every(item => item.status === 'pass');
    status.complete = status.units.filter(item => item.complete).length;
    status.next = result.next;
    status.state = result.state;
    paintBanner();
    if (result.next) {
      unit.value = result.next.unit;
      metric.value = result.next.metric;
    }
    reform();
    for (const hook of hooks) hook();
  }

  const form = el('form', { 'data-entry': '', onsubmit: async event => {
    event.preventDefault();
    confirm.disabled = true;
    try {
      const response = await write('rework-reading', {
        unit: unit.value, metric: metric.value, instrument: instrument.value, analyst: analyst.value,
        at: new Date(at.value + 'Z').toISOString(),
        value: metric.value === 'visual' ? input.value : Number(input.value),
        replaces: mode === 'fresh' ? null : finding().id, reason: reason.value,
      });
      applyChange(response.result, response.revision);
    } catch (error) {
      report(error.message, true);
      confirm.disabled = false;
    }
  } }, el('h2', {}, '检测录入'),
    el('div', { class: 'pair' }, field('样件', unit), field('检测项目', metric)), drawer,
    el('div', { class: 'pair' }, field('检验员', analyst), field('检测时间（UTC）', at)), confirm);

  unit.addEventListener('change', reform);
  metric.addEventListener('change', reform);
  reform();
  paintBanner();
  const rows = [title('返工 ' + id, status.title + ' · 原批 ' + status.batch + ' · 原签发 #' + status.source),
    el('nav', {}, link('原批放行核对', { view: 'check', id: status.batch }),
      link('原签发档案', { view: 'archive', id: status.batch, number: status.source })),
    banner, form, extras];
  void import('./rework-extras.js').then(module => module.augment({
    id, status, write, report, refresh, open, applyChange,
    container: extras, register: hook => hooks.push(hook),
  })).catch(error => report(error.message, true));
  return rows;
}
