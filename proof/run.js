import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openLedger } from '../book/ledger.js';
import { seed, seedRework, stamp } from '../lot/fixtures.js';
import { station } from '../server.js';
import { build } from './build.js';
import { engine, observe } from './chromium.js';
import { compare, transfer } from './resources.js';
import { journey, narrow, rework } from './scenarios.js';

async function running(browser, root, task, mobile, seedFn = seed) {
  const ledger = openLedger(':memory:', () => new Date(stamp));
  seedFn(ledger);
  const server = station(ledger, root);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    return await observe(browser, origin, task, mobile);
  } finally {
    await new Promise(resolve => server.close(resolve));
    ledger.close();
  }
}

export async function acceptance() {
  const folder = await mkdtemp(join(tmpdir(), 'pilot-chromium-'));
  let browser;
  try {
    await build('split', join(folder, 'split'));
    await build('single', join(folder, 'single'));
    browser = await engine();
    const split = await running(browser, join(folder, 'split'), journey, false);
    const single = await running(browser, join(folder, 'single'), journey, false);
    const mobile = await running(browser, join(folder, 'split'), narrow, true);
    const reworkRun = await running(browser, join(folder, 'split'), rework, true, seedRework);
    assert.deepEqual(split.outcome, single.outcome);
    assert.equal(split.phases[0].script.files.length, 2);
    assert.equal(single.coverage.length, 1);
    assert.ok(split.coverage.length >= 6);
    for (const run of [split, single, mobile, reworkRun]) {
      assert.equal(run.errors.length, 0);
      assert.ok(run.width <= run.viewport);
    }
    const KiB = 1024;
    const entryMark = reworkRun.marks.find(([name]) => name === 'rework:ready');
    assert.ok(entryMark, '返工直达页缺少就绪标记');
    const entry = transfer(reworkRun.resources, 0, entryMark[1]);
    const voucher = reworkRun.phases.find(row => row.name === 'voucher');
    assert.ok(entry.script.transfer + entry.api.transfer <= 17 * KiB,
      '返工直达页录入可用前实传 ' + (entry.script.transfer + entry.api.transfer) + ' 字节');
    assert.ok(voucher.api.transfer <= 3 * KiB, '换件凭证业务响应实传 ' + voucher.api.transfer + ' 字节');
    assert.ok(reworkRun.cls <= 0.05, '返工办理 CLS ' + reworkRun.cls);
    const comparison = compare(split, single);
    assert.ok(comparison.reduction > 0);
    return { comparison, split, single, mobile, rework: reworkRun };
  } finally {
    await browser?.close();
    await rm(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  console.log(JSON.stringify(await acceptance(), null, 2));
}
