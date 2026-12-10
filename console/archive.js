import { proofCard } from './proof-card.js';
import { el, field, gridTable, link, names, readingValue, select, stages, title, tr } from './ui.js';

function decision(data, read, report, live, focus) {
  const active = new Set(data.evaluation.units.flatMap(row => row.findings.map(finding => finding.id)));
  const proof = proofCard(data.number, read, report, live);
  if (focus) requestAnimationFrame(() => {
    if (live()) void proof.open(focus);
  });
  const rows = data.readings.map(row => tr({ 'data-frozen-reading': row.id }, [row.unit, names[row.metric],
    readingValue(row.value), row.at, row.instrument, active.has(row.id) ? '裁决依据' : '被替代',
    el('button', { type: 'button', onclick: () => void proof.open(row.id) }, '核查 #' + row.id)]));
  return el('section', { class: 'stack', 'data-frozen': data.number }, el('div', { class: 'card' },
    el('h2', {}, '#' + data.number + ' · ' + stages[data.outcome]),
    el('p', {}, data.inspector + ' · ' + data.at), el('p', {}, data.note),
    el('p', {}, '证据修订 ' + data.evidenceRevision + ' · ' + stages[data.evaluation.state]),
    el('p', { class: 'hash', 'data-digest': data.digest }, data.digest),
    el('nav', {}, el('a', { download: true, href: '/api/certificate?' +
      new URLSearchParams({ id: data.batch, number: data.number }) }, '下载结论 CSV'),
    link('查看这版读数分布', { id: data.batch, view: 'chart', number: data.number }))),
  rows.length ? gridTable(['样件', '指标', '读数', '时间 UTC', '设备', '状态', '凭据'], rows) :
    el('p', {}, '签发时尚无检测读数。'),
  proof.element);
}

function compare(id, records, current, open) {
  const options = records.map(row => [String(row.number), '#' + row.number + ' ' + stages[row.outcome]]);
  const before = select('before', options, String(records[1].number));
  const after = select('after', options, String(current));
  return el('form', { onsubmit: event => {
    event.preventDefault();
    open({ id, view: 'archive', number: current, before: before.value, after: after.value });
  } }, el('h2', {}, '结论对照'), el('div', { class: 'pair' }, field('起始结论', before), field('结束结论', after)),
  el('button', { type: 'submit' }, '比较结论'));
}

function delta(value) {
  const rows = value.observations.map(item => tr({ 'data-change': item.unit + ':' + item.metric }, [
    item.unit, names[item.metric], readingValue(item.prior?.value), stages[item.prior?.status],
    readingValue(item.current.value), stages[item.current.status],
  ]));
  return el('section', { class: 'card', 'data-comparison': value.from + ':' + value.to },
    el('h2', {}, '冻结证据差异'),
    el('p', {}, value.outcomeChanged ? '处置结果已变化' : '处置结果相同'),
    el('p', {}, '完整样件 ' + value.coverageBefore.complete + ' → ' + value.coverageAfter.complete),
    rows.length ? gridTable(['样件', '指标', '原读数', '原状态', '新读数', '新状态'], rows) :
      el('p', {}, '没有不同的有效读数。'));
}

export async function render({ id, read, query, open, report, live }) {
  const { records } = await read('archive');
  const header = title(id + ' 签发档案');
  if (!records.length) return [header, el('p', {}, '当前批次尚无签发记录。')];
  const current = query.get('number') ?? records[0].number;
  const selectDate = el('nav', { 'aria-label': '历史结论' }, records.map(row =>
    link('结论 #' + row.number, { id, view: 'archive', number: row.number })));
  const snapshot = await read('decision', { number: current });
  const criteria = records.length >= 2 ? compare(id, records, current, open) : null;
  let changes = null;
  if (query.has('before') && query.has('after')) {
    try {
      changes = delta(await read('changes', { before: query.get('before'), after: query.get('after') }));
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      changes = el('p', { class: 'warning' }, error.message);
    }
  }
  return [header, selectDate, decision(snapshot, read, report, live, query.get('reading')), criteria, changes].filter(Boolean);
}
