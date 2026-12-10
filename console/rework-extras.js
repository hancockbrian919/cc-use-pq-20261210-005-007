import { el, field, gridTable, link, names, select, stages, tr } from './ui.js';
import { reworkText } from './rework.js';

const findText = {
  pass: '符合', missing: '待办', corrected: '待核 · 原批已更正', voucher: '待换件凭证',
  olditem: '待新件实测', uncalibrated: stages.uncalibrated, outlier: stages.outlier,
};

export function augment({ id, status, write, report, refresh, open, applyChange, container, register }) {
  const unitsCard = el('section', { class: 'card' });
  const findingsCard = el('section', { class: 'card' });

  function voucherForm(unitId) {
    const code = el('input', { required: true, maxlength: 40 });
    const by = el('input', { required: true, maxlength: 28 });
    const when = el('input', { type: 'datetime-local', value: status.now.slice(0, 16), required: true });
    const go = el('button', { type: 'submit' }, '登记换件凭证');
    return el('form', { 'data-voucher-form': unitId, onsubmit: async event => {
      event.preventDefault();
      go.disabled = true;
      try {
        const response = await write('rework-voucher', { unit: unitId, code: code.value, by: by.value,
          at: new Date(when.value + 'Z').toISOString() });
        applyChange(response.result, response.revision);
      } catch (error) {
        report(error.message, true);
        go.disabled = false;
      }
    } }, el('h3', {}, unitId + ' 换件凭证'),
      el('div', { class: 'pair' }, field('凭证编号', code), field('经办人', by)),
      field('更换时间（UTC）', when), go);
  }

  function paintUnits() {
    unitsCard.replaceChildren(el('h2', {}, '实物核查'),
      gridTable(['样件', '工序', '实物', '换件凭证'], status.units.map(row => tr({ 'data-unit': row.unit }, [
        row.unit + ' · ' + row.box + ' 箱', reworkText.handling[row.handling],
        reworkText.item[row.item],
        row.handling === 'replaced' ? row.voucher ?
          el('span', { 'data-voucher': row.unit }, row.voucher.code + ' · 更换于 ' + row.voucher.at) :
          '待凭证' : '—',
      ]))),
      ...status.units.filter(row => row.handling === 'replaced' && !row.voucher)
        .map(row => voucherForm(row.unit)),
      ...status.units.filter(row => row.attributed?.length).map(row =>
        el('p', { class: 'secondary', 'data-attributed': row.unit },
          row.unit + ' 保留读数：' + row.attributed.map(item => '#' + item.id + ' → ' + reworkText.item[item.item])
            .join('，'))));
  }

  function paintFindings() {
    findingsCard.replaceChildren(el('h2', {}, '项目核对'),
      gridTable(['样件', '指标', '依据', '核对', '实物'], status.units.flatMap(row => row.findings.map(finding => {
        const basis = finding.basis === 'carry' ? '沿用 原批#' + finding.id :
          finding.basis === 'session' ? '当次 #' + finding.id : '—';
        const note = finding.status === 'corrected' ?
          findText.corrected + '（#' + finding.id + '→#' + finding.supersededBy + '）' : findText[finding.status];
        return tr({ 'data-finding': row.unit + ':' + finding.metric, 'data-status': finding.status },
          [row.unit, names[finding.metric], basis, note,
            finding.item ? reworkText.item[finding.item] : '—']);
      }))));
  }

  const outcome = select('outcome', []);
  const inspector = el('input', { required: true, maxlength: 28 });
  const note = el('input', { required: true, maxlength: 160 });
  const signGo = el('button', { type: 'submit' }, '签发返工结论');
  const signForm = el('form', { onsubmit: async event => {
    event.preventDefault();
    signGo.disabled = true;
    try {
      await write('rework-sign', {
        expected: { revision: status.revision, batch: status.batchRevision },
        outcome: outcome.value, inspector: inspector.value, note: note.value,
      });
      open({ view: 'rework-archive', id });
    } catch (error) {
      report(error.message, true);
      if (error.code === 'stale') refresh();
      else signGo.disabled = false;
    }
  } });

  function paintSign() {
    const signed = status.decisions[0]?.evidenceRevision === status.revision;
    outcome.replaceChildren(...[['hold', '隔离'], ...(status.state === 'eligible' ? [['release', '放行']] : [])]
      .map(([key, text]) => el('option', { value: key }, text)));
    signGo.disabled = !!signed;
    signForm.replaceChildren(el('h2', {}, '质量结论'),
      el('div', { class: 'pair' }, field('处置结果', outcome), field('质量负责人', inspector)),
      field('签发说明', note), signGo,
      signed ? el('p', { 'data-signed': status.decisions[0].number },
        '本版已有结论 ' + stages[status.decisions[0].outcome] + ' #' + status.decisions[0].number + ' · ',
        link('查阅返工档案', { view: 'rework-archive', id })) : null);
  }

  function paintAll() {
    paintUnits();
    paintFindings();
    paintSign();
  }
  register(paintAll);
  paintAll();
  container.replaceChildren(unitsCard, findingsCard, signForm);
}
