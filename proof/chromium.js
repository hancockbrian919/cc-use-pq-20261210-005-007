import { chromium } from 'playwright-core';
import { execution, layout, transfer } from './resources.js';

function inBrowser() {
  performance.setResourceTimingBufferSize(500);
  window.shiftLog = [];
  new PerformanceObserver(list => {
    for (const row of list.getEntries()) {
      window.shiftLog.push({ time: row.startTime, shift: row.value, recent: row.hadRecentInput });
    }
  }).observe({ type: 'layout-shift', buffered: true });
}

export async function engine() {
  return chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'] });
}

async function throttle(session, narrow) {
  await session.send('Network.enable');
  await session.send('Network.setCacheDisabled', { cacheDisabled: true });
  if (narrow) {
    await session.send('Network.emulateNetworkConditions',
      { offline: false, latency: 50, downloadThroughput: 640000, uploadThroughput: 270000 });
    await session.send('Emulation.setCPUThrottlingRate', { rate: 3 });
  }
}

export async function observe(browser, origin, scenario, narrow = false) {
  const session = await browser.newContext(narrow ?
    { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true } :
    { viewport: { width: 1330, height: 900 }, acceptDownloads: true });
  try {
    const page = await session.newPage();
    page.setDefaultTimeout(7500);
    await page.addInitScript(inBrowser);
    await throttle(await session.newCDPSession(page), narrow);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.coverage.startJSCoverage();
    const marks = [];
    async function phase(area, name = area) {
      await page.locator('[data-area="' + area + '"]').waitFor();
      marks.push({ name, time: await page.evaluate(() => performance.now()) });
    }
    let outcome;
    try {
      outcome = await scenario(page, origin, phase);
    } catch (error) {
      const dom = await page.locator('main').innerText().catch(() => '');
      throw new Error(page.url() + '\n' + dom + '\n' + errors.join('\n'), { cause: error });
    }
    const observed = await page.evaluate(() => ({
      resources: performance.getEntriesByType('resource').map(row => row.toJSON()),
      shifts: window.shiftLog,
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
      marks: performance.getEntriesByType('mark').map(row => [row.name, row.startTime]),
    }));
    const coverage = await page.coverage.stopJSCoverage();
    return { chromium: browser.version(), narrow, outcome, errors,
      phases: marks.map(({ name, time }, index) => {
        const previous = marks[index - 1]?.time ?? 0;
        return { name, elapsed: Math.round(time - previous), ...transfer(observed.resources, previous, time) };
      }),
      coverage: execution(coverage, origin), cls: layout(observed.shifts),
      viewport: observed.viewport, width: observed.width, marks: observed.marks,
      resources: observed.resources,
    };
  } finally {
    await session.close();
  }
}
