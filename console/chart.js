import { paint } from './chart-engine.js';
import { el, field, gridTable, link, names, select, stages, title, tr } from './ui.js';

function pointInspector(id, number, series, canvas) {
  const options = series.points.map(row => [String(row.id), row.unit + ' · #' + row.id]);
  const choose = select('point', options);
  const detail = el('div', { 'aria-live': 'polite' });
  function activate(index) {
    const row = series.points[index];
    choose.selectedIndex = index;
    paint(canvas, series, row.id);
    detail.replaceChildren(el('p', { 'data-focus-reading': row.id },
      row.unit + ' · ' + row.value + ' µm · ' + stages[row.state]),
    number ? link('核查签发时的读数', { id, view: 'archive', number, reading: row.id }) :
      link('打开当前样件检测', { id, view: 'input', unit: row.unit, metric: series.metric }));
  }
  choose.addEventListener('change', () => activate(choose.selectedIndex));
  choose.addEventListener('keydown', event => {
    if (!['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    activate(event.key === 'Home' ? 0 : options.length - 1);
  });
  activate(0);
  return el('div', { class: 'pair' }, field('定位一条读数', choose), detail);
}

export async function render({ id, read, query, live, report }) {
  const { records } = await read('archive');
  const initial = records.some(row => String(row.number) === query.get('number')) ? query.get('number') : '';
  const historic = select('number', [['', '当前检验'], ...records.map(row =>
    [String(row.number), stages[row.outcome] + ' #' + row.number])], initial);
  const metric = select('metric', [['thickness', '厚度'], ['distortion', '翘曲']],
    query.get('metric') === 'distortion' ? 'distortion' : 'thickness');
  const canvas = el('canvas', { width: 610, height: 210, 'aria-label': '读数及合格带' });
  const output = el('section', { class: 'stack', 'data-series': '' });
  let generation = 0;
  async function update() {
    const requested = ++generation;
    const key = metric.value, number = historic.value;
    output.dataset.series = '';
    output.replaceChildren(el('p', {}, '正在加载读数'));
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    try {
      const series = await read('distribution', number ? { metric: key, number } : { metric: key });
      if (!live() || generation !== requested) return;
      if (!series.points.length) paint(canvas, series);
      output.dataset.series = key;
      output.dataset.evidence = series.revision;
      const list = series.points.map(row => tr({ 'data-point': row.id },
        [row.unit, row.box, row.value, stages[row.state], '#' + row.id]));
      output.replaceChildren(el('p', {}, names[key] + ' · 证据修订 ' + series.revision + ' · 合格带 ' +
        series.range.min + '–' + series.range.max + ' µm'),
      list.length ? pointInspector(id, number, series, canvas) : null,
      list.length ? gridTable(['样件', '箱', '读数', '核对', '来源'], list) : el('p', {}, '此版无读数'));
      performance.mark('distribution:painted');
    } catch (error) {
      if (live() && generation === requested && error.name !== 'AbortError') {
        output.replaceChildren(el('p', {}, error.message));
        report(error.message, true);
      }
    }
  }
  for (const node of [historic, metric]) node.addEventListener('change', () => void update());
  await update();
  return [title(id + ' 读数分布'), el('section', { class: 'card' },
    el('div', { class: 'pair' }, field('证据范围', historic), field('数值指标', metric)), canvas, output)];
}
