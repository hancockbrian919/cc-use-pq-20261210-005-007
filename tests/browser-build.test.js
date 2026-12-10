import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from '../proof/build.js';
import { compare, execution, layout, transfer } from '../proof/resources.js';
import { coordinates } from '../console/chart-engine.js';

test('真实打包让分布和凭据模块只在各自工作区载入', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pilot-build-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const split = await build('split', join(root, 'split'));
  const full = await build('single', join(root, 'single'));
  const main = split.chunks.find(row => row.entry);
  assert.equal(main.dynamic.length, 7);
  assert.equal(full.chunks.length, 1);
  assert.ok(main.bytes < full.chunks[0].bytes);
  assert.ok(main.brotli < full.chunks[0].brotli);
  assert.ok(!main.modules.includes('console/chart-engine.js'));
  assert.ok(!main.modules.includes('console/proof-card.js'));
  assert.ok(!main.modules.includes('console/rework.js'));
  assert.ok(!main.modules.includes('console/catalog.js'));
  const catalog = split.chunks.find(row => row.modules.includes('console/catalog.js'));
  assert.ok(catalog.path.startsWith('/assets/catalog-'));
  const chart = split.chunks.find(row => row.modules.includes('console/chart-engine.js'));
  assert.ok(chart.path.startsWith('/assets/chart-'));
  assert.ok(full.chunks[0].modules.includes('console/chart-engine.js'));
  const rework = split.chunks.find(row => row.modules.includes('console/rework.js'));
  assert.ok(rework.path.startsWith('/assets/rework-'));
  assert.ok(rework.dynamic.some(path => path.includes('rework-workbench-')));
  assert.ok(rework.dynamic.some(path => path.includes('rework-trace-')));
  assert.ok(rework.dynamic.some(path => path.includes('rework-studio-')));
  assert.ok(rework.bytes < 10000, '直达返工页核心分块应保持轻量');
  for (const chunk of split.chunks) {
    const file = await readFile(join(root, 'split', chunk.path));
    assert.equal(file.byteLength, chunk.bytes);
    assert.match(chunk.path, /^\/assets\/[\w-]+-[\da-f]+\.js$/);
  }
  const index = await readFile(join(root, 'split', 'index.html'), 'utf8');
  assert.ok(index.includes(main.path));
  const manifest = await readFile(join(root, 'split', 'manifest.json'), 'utf8');
  assert.deepEqual(JSON.parse(manifest), split);
  await assert.rejects(build('invalid', root), RangeError);
});

test('按完成时点归入浏览器实际资源，脚本和 API 单独计量', () => {
  const row = (path, startTime, responseEnd, encodedBodySize, transferSize) => ({
    name: 'http://local.test' + path, startTime, responseEnd, encodedBodySize, transferSize,
  });
  const data = [
    row('/assets/main.js', 0, 10, 600, 900), row('/api/lots', 11, 17, 120, 420),
    row('/main.css', 1, 3, 250, 550), row('/assets/detail.js', 13, 23, 400, 700),
    row('/api/details?id=P-021', 17, 27, 900, 1200), row('/api/details?next=true', 29, 30, 300, 0),
  ];
  const first = transfer(data, 0, 17);
  const middle = transfer(data, 17, 30);
  assert.equal(first.script.response, 600);
  assert.equal(first.api.transfer, 420);
  assert.equal(middle.script.response, 400);
  assert.equal(middle.script.files[0].start, 13);
  assert.equal(middle.api.response, 1200);
  assert.equal(middle.api.transfer, 1200);
  assert.deepEqual(middle.api.files.map(row => row.path), ['/api/details', '/api/details']);
  assert.deepEqual(compare({ phases: [first] }, { phases: [{ script: { response: 2400 } }] }),
    { split: 600, single: 2400, reduction: 1800, percent: 75 });
});

test('布局位移和覆盖数按页面实际样本归并', () => {
  const shifts = [{ time: 1, shift: 0.1 }, { time: 300, shift: 0.075 }, { time: 900, shift: 0.5, recent: true },
    { time: 1800, shift: 0.2 }, { time: 2000, shift: 0.025 }];
  assert.equal(layout(shifts), 0.225);
  assert.equal(layout([]), 0);
  const origin = 'http://localhost:8191';
  const coverage = execution([
    { url: origin + '/assets/main.js', functions: [{ ranges: [{ count: 0 }] }, { ranges: [{ count: 2 }] }] },
    { url: origin + '/assets/chart.js', functions: [{ ranges: [{ count: 2 }] }] },
    { url: 'http://other/assets/chart.js', functions: [] },
  ], origin);
  assert.deepEqual(coverage, [{ path: '/assets/chart.js', functions: 1, reached: 1 },
    { path: '/assets/main.js', functions: 2, reached: 1 }]);
});

test('分布图的真实公差区间与异常读数各占正确坐标', () => {
  const series = { range: { min: 980, max: 1020 }, points: [
    { id: 1, value: 960 }, { id: 2, value: 1004 }, { id: 3, value: 1040 },
  ] };
  const plotted = coordinates(series, 610, 210);
  assert.ok(plotted.floor < 960);
  assert.ok(plotted.ceiling > 1040);
  assert.ok(plotted.points[0].y > plotted.bottom);
  assert.ok(plotted.points[1].y < plotted.bottom && plotted.points[1].y > plotted.top);
  assert.ok(plotted.points[2].y < plotted.top);
  assert.ok(plotted.points[2].x > plotted.points[0].x);
  assert.equal(plotted.points[1].id, 2);
  const empty = coordinates({ ...series, points: [] }, 610, 210);
  assert.deepEqual(empty.points, []);
  assert.ok(empty.top < empty.bottom);
});
