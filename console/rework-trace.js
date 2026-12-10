import { el, field, names } from './ui.js';

function matchCard(match) {
  const original = match.scope === 'original';
  const readingLabel = original ?
    '原批 ' + match.batch + ' · 签发 ' + match.releaseLabel + '（#' + match.decisionNumber + '）· 读数 #' + match.readingId :
    '返工单 ' + match.rwId + ' · 当次实测 RW #' + match.rid + (match.certNo ? ' · 换件凭证 ' + match.certNo : '');
  return el('div', { class: 'trace-match', 'data-trace-match': '', 'data-scope': match.scope,
    'data-physical': match.physicalId, 'data-reading': original ? match.readingId : match.rid },
    el('p', {}, el('span', { class: 'badge badge-' + (original ? 'carry' : 'measured') },
      original ? '原批凭据' : '返工实测'), ' ', match.objectLabel),
    el('p', {}, match.value + ' · ' + match.instrument + ' · ' + match.at + ' · ' + match.analyst),
    el('p', { class: 'hash' }, readingLabel),
    el('p', { class: 'secondary' }, '确认实物标识：' + match.physicalId));
}

export function mount({ read, rwId, report }) {
  const input = el('input', { type: 'search', maxlength: 60, placeholder: 'T3 或读数号 1', 'data-trace-q': '' });
  const results = el('div', { class: 'stack', 'data-trace-results': '' },
    el('p', { class: 'secondary' }, '输入样件号位或读数编号后追溯。'));
  let generation = 0;
  async function search() {
    const q = input.value.trim();
    const request = ++generation;
    results.replaceChildren(el('p', {}, '正在追溯…'));
    try {
      const data = await read('rework-trace', { rw: rwId, q });
      if (request !== generation) return;
      if (!data.groups.length) {
        results.replaceChildren(el('p', {}, '没有匹配的凭据。'));
        return;
      }
      results.replaceChildren(...data.groups.map(group => el('section', { class: 'card trace-group',
        'data-trace-group': group.key },
        el('h3', {}, group.slot + ' · ' + names[group.metric] + ' · 项目 ' + group.key),
        group.original.length ? group.original.map(matchCard) : el('p', { class: 'secondary' }, '原批无匹配读数。'),
        group.rework.length ? group.rework.map(matchCard) : el('p', { class: 'secondary' }, '返工尚无匹配实测。'))));
    } catch (error) {
      if (request === generation) {
        results.replaceChildren(el('p', { class: 'warning' }, error.message));
        report?.(error.message, true);
      }
    }
  }
  const form = el('form', { class: 'trace-form', onsubmit: event => {
    event.preventDefault();
    void search();
  } }, field('追溯条件（样件号位或读数编号）', input),
    el('button', { type: 'submit', 'data-trace-search': '' }, '追溯'));
  return el('div', { class: 'stack', 'data-trace-panel': '' }, form, results);
}
