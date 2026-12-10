export const stages = {
  eligible: '可以放行', incomplete: '抽样覆盖不足', blocked: '有阻断证据',
  missing: '未检', pass: '符合', uncalibrated: '设备超出有效期', outlier: '超出规格',
  hold: '隔离', release: '放行', clear: '无瑕疵', mark: '有瑕疵',
};
export const names = { thickness: '厚度', distortion: '翘曲', visual: '外观' };

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== null && value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter(value => value !== null && value !== undefined && value !== false));
  return node;
}

export function field(label, node) {
  node.setAttribute('aria-label', label);
  return el('label', {}, el('span', {}, label), node);
}

export function select(name, choices, value) {
  return el('select', { name }, choices.map(([key, title]) =>
    el('option', { value: key, selected: key === value }, title)));
}

export function link(text, options) {
  return el('a', { href: '/?' + new URLSearchParams(options) }, text);
}

export function title(heading, description) {
  return el('div', {}, el('h1', {}, heading), description ? el('p', { class: 'secondary' }, description) : null);
}

export function gridTable(labels, rows) {
  return el('div', { class: 'table' }, el('table', {},
    el('thead', {}, el('tr', {}, labels.map(label => el('th', { scope: 'col' }, label)))),
    el('tbody', {}, rows)));
}

export function tr(attrs, values) {
  return el('tr', attrs, values.map(value => el('td', {}, value ?? '—')));
}

export function readingValue(value) {
  return typeof value === 'string' ? stages[value] ?? value : value ?? '—';
}

export async function api(path, args, { signal, payload } = {}) {
  const url = '/api/' + path + '?' + new URLSearchParams(args ?? {});
  const reply = await fetch(url, {
    signal,
    ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload) } : {}),
  });
  const result = await reply.json();
  if (!reply.ok) throw Object.assign(new Error(result.message), { code: result.code, status: reply.status });
  return result;
}
