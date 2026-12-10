import { api, el, link, title } from './ui.js';

const views = {
  catalog: ['批次目录', () => import('./catalog.js')],
  sheet: ['清单导入', () => import('./sheet.js')],
  check: ['放行核对', () => import('./check.js')],
  input: ['检测录入', () => import('./register.js')],
  chart: ['读数分布', () => import('./chart.js')],
  archive: ['签发档案', () => import('./archive.js')],
  rework: ['返工办理', () => import('./rework.js')],
  'rework-archive': ['返工档案', () => import('./rework-archive.js')],
};
const main = document.querySelector('#main');
const feedback = document.querySelector('#feedback');
let active;
const mutations = new Map();

function open(args) {
  history.pushState(null, '', '/?' + new URLSearchParams(args));
  void render();
}

function scope(id, area) {
  if (area === 'rework' || area === 'rework-archive') {
    return el('nav', { 'aria-label': '批次工作区' }, link('批次目录', {}),
      [['rework', '返工办理'], ['rework-archive', '返工档案']].map(([view, name]) =>
        el('a', { href: '/?' + new URLSearchParams({ view, id }), 'aria-current': view === area ? 'page' : null }, name)));
  }
  return el('nav', { 'aria-label': '批次工作区' }, link('批次目录', {}),
    Object.entries(views).filter(([view]) => !['catalog', 'rework', 'rework-archive'].includes(view))
      .map(([view, [name]]) => el('a', {
        href: '/?' + new URLSearchParams({ view, id }), 'aria-current': view === area ? 'page' : null,
      }, name)));
}

async function submit(path, id, data) {
  const stamp = JSON.stringify([path, id, data]);
  const request = mutations.get(stamp) ?? 'form-' + crypto.randomUUID();
  mutations.set(stamp, request);
  if (mutations.size > 50) mutations.delete(mutations.keys().next().value);
  try {
    const result = await api(path, {}, { payload: { id, data, request } });
    mutations.delete(stamp);
    return result;
  } catch (error) {
    if (error.status >= 400 && error.status < 500) mutations.delete(stamp);
    throw error;
  }
}

async function render() {
  active?.abort();
  const controller = active = new AbortController();
  const live = () => active === controller;
  const query = new URL(location.href).searchParams;
  const id = query.get('id');
  const requested = query.get('view');
  const area = id && Object.hasOwn(views, requested) ? requested : 'catalog';
  const read = (path, args) => api(path, { ...(id && area !== 'catalog' ? { id } : {}), ...args },
    { signal: controller.signal });
  const write = (path, data) => submit(path, id, data);
  const report = (message, error = false) => {
    if (!live()) return;
    feedback.textContent = message;
    feedback.classList.toggle('warning', error);
  };
  const refresh = () => { if (live()) void render(); };
  main.removeAttribute('data-area');
  main.setAttribute('aria-busy', 'true');
  main.replaceChildren(...(area === 'catalog' ? [] : [scope(id, area)]));
  report('');
  try {
    const view = (await views[area][1]()).render;
    const rows = await view({ id, read, write, query, open, report, refresh, live });
    if (!live()) return;
    main.append(...rows);
    main.dataset.area = area;
    performance.mark(area + ':ready');
  } catch (error) {
    if (live()) main.append(title('暂时无法打开工作区', error.message), link('返回批次目录', {}));
  } finally {
    if (live()) main.setAttribute('aria-busy', 'false');
  }
}

document.addEventListener('click', event => {
  const node = event.target.closest('a[href]');
  if (!node || node.origin !== location.origin || node.target || node.hasAttribute('download') ||
      event.button !== 0 || event.defaultPrevented || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
  event.preventDefault();
  history.pushState(null, '', node.href);
  void render();
});
addEventListener('popstate', () => void render());
void render();
