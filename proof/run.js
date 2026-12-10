import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openLedger } from '../book/ledger.js';
import { seed, stamp } from '../lot/fixtures.js';
import { seedReleasedCover } from './rework-setup.js';
import { station } from '../server.js';
import { build } from './build.js';
import { engine, observe } from './chromium.js';
import { compare } from './resources.js';
import { journey, narrow, rework } from './scenarios.js';

async function running(browser, root, task, mobile, options = {}) {
  const ledger = openLedger(':memory:', options.clock ?? (() => new Date(stamp)));
  if (options.setup) options.setup(ledger);
  else seed(ledger);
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
    const reworkMobile = await running(browser, join(folder, 'split'), rework, true, {
      clock: () => new Date('2026-12-10T10:30:00.000Z'),
      setup: ledger => seedReleasedCover(ledger),
    });
    assert.deepEqual(split.outcome, single.outcome);
    assert.equal(split.phases[0].script.files.length, 2);
    assert.ok(split.phases[0].script.files.some(file => file.path.includes('/assets/catalog-')));
    assert.equal(single.coverage.length, 1);
    assert.ok(split.coverage.length >= 6);
    for (const run of [split, single, mobile, reworkMobile]) {
      assert.equal(run.errors.length, 0, run.errors.join('\n'));
      assert.ok(run.width <= run.viewport);
    }
    const comparison = compare(split, single);
    assert.ok(comparison.reduction > 0);

    // 返工窄屏关口：直达页到录入动作与有效依据可用，脚本+业务接口实传 ≤ 17 KiB。
    const entry = reworkMobile.phases.find(phase => phase.name === 'entry');
    assert.ok(entry, '缺少返工 entry 阶段');
    const entryBytes = entry.script.transfer + entry.api.transfer;
    const entryScripts = entry.script.files.map(file => file.path);
    assert.ok(entryScripts.some(path => path.startsWith('/assets/main-')), 'entry 缺少主脚本');
    assert.ok(entryScripts.some(path => path.includes('/assets/rework-')), 'entry 缺少返工页面脚本');
    assert.ok(!entryScripts.some(path => path.includes('workbench') || path.includes('trace') || path.includes('studio')),
      '直达页不应预载后续懒加载分块: ' + entryScripts.join(','));
    assert.ok(entryBytes <= 17 * 1024, '返工直达页实传 ' + entryBytes + ' 字节超过 17 KiB');

    // 换件凭证响应（影响与可继续检查）新增业务响应实传 ≤ 3 KiB。
    const cert = reworkMobile.phases.find(phase => phase.name === 'cert');
    assert.ok(cert, '缺少返工 cert 阶段');
    assert.equal(cert.api.files.length, 1);
    assert.equal(cert.api.files[0].path, '/api/rework-replace');
    assert.ok(cert.api.transfer <= 3 * 1024, '换件凭证响应实传 ' + cert.api.transfer + ' 字节超过 3 KiB');
    assert.ok(reworkMobile.cls <= 0.05, '返工整次 CLS ' + reworkMobile.cls + ' 超过 0.05');

    return { comparison, split, single, mobile, reworkMobile,
      reworkBudget: { entryBytes, entryKiB: Math.round(entryBytes / 1024 * 100) / 100,
        certTransfer: cert.api.transfer, certKiB: Math.round(cert.api.transfer / 1024 * 100) / 100,
        cls: reworkMobile.cls, entryScripts } };
  } finally {
    await browser?.close();
    await rm(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  console.log(JSON.stringify(await acceptance(), null, 2));
}
