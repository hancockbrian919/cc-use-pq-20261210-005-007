import { proofCard } from './proof-card.js';
import { el, field, gridTable, link, names, readingValue, select, stages, title, tr } from './ui.js';

const reworkState = { eligible: '可签发', incomplete: '待完成', blocked: '有阻断' };

function reworkCreate(snapshot, write, open, report) {
  const by = el('input', { required: true, maxlength: 28 });
  const selects = snapshot.evaluation.units.map(row => [row.unit,
    select('handling-' + row.unit, [['surface', '表面处理 · 沿用厚度证据'], ['replaced', '已更换 · 全部重检']], 'surface')]);
  const go = el('button', { type: 'submit' }, '创建返工');
  return el('form', { onsubmit: async event => {
    event.preventDefault();
    go.disabled = true;
    try {
      const response = await write('rework-open', { source: snapshot.number, by: by.value,
        units: selects.map(([unit, node]) => ({ unit, handling: node.value })) });
      open({ view: 'rework', id: response.result.id });
    } catch (error) {
      report(error.message, true);
      go.disabled = false;
    }
  } }, el('h2', {}, '从签发 #' + snapshot.number + ' 创建返工'),
  el('p', { class: 'secondary' }, '按实际工序选择每个样件的处理方式；表面处理的样件沿用原签发确认的厚度证据。'),
  el('div', { class: 'pair' }, selects.map(([unit, node]) => field('样件 ' + unit, node))),
  field('经办人', by), go);
}

function reworkList(records) {
  return el('section', { class: 'card' }, el('h2', {}, '返工记录'),
    records.length ? gridTable(['返工', '来源签发', '状态', ''], records.map(row =>
      tr({ 'data-rework': row.id }, [row.id, '#' + row.source,
        reworkState[row.state] + (row.outcome ? ' · ' + stages[row.outcome] + ' #' + row.number : '') +
          (row.dirty ? ' · 有新增检验' : ''),
        link('打开返工', { view: 'rework', id: row.id })]))) :
      el('p', {}, '尚无返工记录。'));
}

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

export async function render({ id, read, write, query, open, report, live }) {
  const { records } = await read('archive');
  const reworks = await read('reworks');
  const header = title(id + ' 签发档案');
  if (!records.length) return [header, el('p', {}, '当前批次尚无签发记录。'), reworkList(reworks.records)];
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
  const create = snapshot.outcome === 'release' ? reworkCreate(snapshot, write, open, report) : null;
  return [header, selectDate, decision(snapshot, read, report, live, query.get('reading')), criteria,
    changes, reworkList(reworks.records), create].filter(Boolean);
}
