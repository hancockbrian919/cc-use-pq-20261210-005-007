import { el, gridTable, link, names, readingValue, stages, title, tr } from './ui.js';

const itemText = { original: '原实物', replacement: '更换件' };
const findText = {
  pass: '符合', missing: '待办', corrected: '待核 · 原批已更正', voucher: '待换件凭证',
  olditem: '待新件实测', uncalibrated: stages.uncalibrated, outlier: stages.outlier,
};

export async function render({ id, read, report }) {
  const status = await read('rework');
  const header = title('返工档案 ' + id, '原批 ' + status.batch + ' · 原签发 #' + status.source);
  if (!status.decisions.length) {
    return [header, el('p', {}, '本次返工尚无签发记录。'),
      link('返回返工办理', { view: 'rework', id })];
  }
  const current = status.decisions[0].number;
  const decision = await read('rework-decision', { number: current });
  const evidenceCard = el('section', { class: 'card', tabindex: '-1' },
    el('h3', {}, '凭据核查'), el('p', {}, '选择要核查的读数。'));

  async function showEvidence(origin, reading) {
    evidenceCard.replaceChildren(el('p', {}, '正在读取凭据'));
    try {
      const data = await read('rework-evidence', { number: current, origin, reading });
      evidenceCard.dataset.proof = origin + ':' + reading;
      evidenceCard.replaceChildren(
        el('h3', {}, (origin === 'carry' ? '原批证据' : '当次实测') + ' · 读数 #' + data.entry.id),
        el('p', {}, '归属 ' + (origin === 'carry' ?
          '原批 ' + data.source.batch + ' · 原签发 #' + data.source.decision : '返工 ' + data.id)),
        el('p', { 'data-item': data.item ?? '' }, '确认实物 ' +
          (data.item ? itemText[data.item] : '待凭证核对') +
          (data.voucher && data.item === 'replacement' ? ' · 凭证 ' + data.voucher.code : '')),
        el('p', {}, data.entry.unit + ' · ' + names[data.entry.metric] + ' · ' +
          readingValue(data.entry.value) + ' · ' + data.entry.instrument + ' · ' + data.entry.analyst),
        el('p', {}, '检测 ' + data.entry.at + ' · 入账 ' + data.entry.recordedAt),
        el('p', {}, data.applied ? '裁决依据 · ' + findText[data.finding] : '该读数不是本项目的裁决依据。'),
        data.also ? el('p', {}, '本签发另有' + (data.also.origin === 'carry' ? '原批证据' : '当次实测') +
          ' #' + data.also.id + '（' + (data.also.item ? itemText[data.also.item] : '待凭证') +
          '），同号读数确认不同实物。') : null,
        data.entry.reason ? el('p', {}, '依据 ' + data.entry.reason) : null);
      evidenceCard.focus();
    } catch (error) {
      evidenceCard.replaceChildren(el('p', {}, error.message));
      report(error.message, true);
    }
  }

  const rows = decision.readings.map(entry => tr({ 'data-frozen': entry.origin + ':' + entry.row.id }, [
    entry.row.unit, names[entry.row.metric], readingValue(entry.row.value),
    entry.origin === 'carry' ? '原批证据 #' + entry.row.id : '当次实测 #' + entry.row.id,
    entry.item ? itemText[entry.item] : '待凭证',
    el('button', { type: 'button', onclick: () => void showEvidence(entry.origin, entry.row.id) },
      '核查 ' + (entry.origin === 'carry' ? '沿用' : '当次') + '#' + entry.row.id),
  ]));
  return [header,
    el('section', { class: 'card', 'data-rework-signed': decision.number },
      el('h2', {}, '#' + decision.number + ' · ' + stages[decision.outcome]),
      el('p', {}, decision.inspector + ' · ' + decision.at),
      el('p', {}, decision.note),
      el('p', {}, '证据修订 ' + decision.evidenceRevision + ' · 原批 ' + decision.batch +
        ' · 原签发 #' + decision.source),
      el('p', { class: 'hash' }, decision.digest),
      el('nav', {}, link('返回返工办理', { view: 'rework', id }),
        link('原签发档案', { view: 'archive', id: decision.batch, number: decision.source }))),
    rows.length ? gridTable(['样件', '指标', '读数', '归属', '实物', '凭据'], rows) :
      el('p', {}, '签发时尚无检测读数。'),
    evidenceCard];
}
