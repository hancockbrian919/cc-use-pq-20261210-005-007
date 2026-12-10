import { el, names, readingValue, stages } from './ui.js';

function describe(data, open) {
  const { entry, prior, replacement } = data;
  return [
    el('h3', {}, entry.unit + ' · ' + names[entry.metric] + ' · 读数 #' + entry.id),
    el('p', {}, '签发 #' + data.number + ' · 证据修订 ' + data.evidenceRevision),
    el('p', {}, '记录 ' + readingValue(entry.value) + ' · ' + entry.instrument + ' · ' + entry.analyst),
    el('p', {}, '检测 ' + entry.at + ' · 入账 ' + entry.recordedAt),
    el('p', {}, data.applied ? '裁决依据 · ' + stages[data.finding] : '该读数在本次签发前已被替代。'),
    entry.reason ? el('p', {}, '复测依据 ' + entry.reason) : null,
    data.citedBy?.length ? el('p', {}, '被返工引用：' + data.citedBy.join('、')) : null,
    el('div', { class: 'line' },
      prior ? el('button', { type: 'button', onclick: () => void open(prior.id) },
        '查看原读数 #' + prior.id) : null,
      replacement ? el('button', { type: 'button', onclick: () => void open(replacement.id) },
        '查看复测 #' + replacement.id) : null),
  ].filter(Boolean);
}

export function proofCard(number, read, report, live) {
  const element = el('section', { class: 'card', tabindex: '-1', 'data-proof': '' },
    el('h3', {}, '检测凭据'), el('p', {}, '选择要核查的读数。'));
  let generation = 0;
  async function open(reading) {
    const request = ++generation;
    element.dataset.proof = '';
    element.setAttribute('aria-busy', 'true');
    element.replaceChildren(el('p', {}, '正在读取 #' + reading));
    try {
      const data = await read('evidence', { number, reading });
      if (!live() || request !== generation) return;
      element.replaceChildren(...describe(data, open));
      element.dataset.proof = String(data.entry.id);
      element.focus();
    } catch (error) {
      if (live() && request === generation && error.name !== 'AbortError') {
        element.replaceChildren(el('p', {}, error.message));
        report(error.message, true);
      }
    } finally {
      if (request === generation) element.setAttribute('aria-busy', 'false');
    }
  }
  return { element, open };
}
