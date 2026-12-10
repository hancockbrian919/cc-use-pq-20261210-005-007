import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const open = (page, name) => page.getByRole('link', { name, exact: true }).click();
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();

const digest = value => createHash('sha256').update(value).digest('hex');

async function sign(page, outcome, note, number) {
  await page.getByLabel('处置结果').selectOption(outcome);
  await page.getByLabel('质量负责人').fill('周工');
  await page.getByLabel('签发说明').fill(note);
  await click(page, '签发结论');
  await page.locator('[data-signed="' + number + '"]').waitFor();
}

async function csv(page) {
  const done = page.waitForEvent('download');
  await open(page, '下载结论 CSV');
  const result = await done;
  const stream = await result.createReadStream();
  const bytes = [];
  for await (const chunk of stream) bytes.push(chunk);
  return { filename: result.suggestedFilename(), body: Buffer.concat(bytes).toString('utf8') };
}

async function picture(page) {
  return digest(await page.locator('canvas').evaluate(canvas => canvas.toDataURL()));
}

async function retest(page) {
  await page.getByLabel('样件').selectOption('T3');
  await page.getByLabel('检测项目').selectOption('thickness');
  assert.equal(await page.locator('[data-replaces]').getAttribute('data-replaces'), '7');
  await page.getByLabel('读数', { exact: true }).fill('1009');
  await page.getByLabel('复测依据').fill('备用仪已过期，台面复核合格');
  await page.getByLabel('检验员').fill('何工');
  await page.getByLabel('检测时间（UTC）').fill('2026-12-06T09:10');
  await click(page, '登记检测');
  await page.locator('[data-readings="10"]').waitFor();
  assert.match(await page.locator('[data-reading="7"]').textContent(), /已替代/);
}

async function importReadings(page) {
  const head = ['unit', 'metric', 'instrument', 'at', 'value', 'analyst', 'replaces', 'reason'];
  const at = '2026-12-07T09:00:00.000Z';
  const rows = [
    ['T4', 'thickness', 'gauge', at, '1007', '何工', '', ''],
    ['T4', 'distortion', 'flat', at, '30', '何工', '', ''],
    ['T4', 'visual', 'lens', at, 'clear', '何工', '', ''],
  ];
  const lines = [head, ...rows].map(row => row.join('\t')).join('\n');
  const paste = page.getByLabel('制表符分隔的检测清单');
  await paste.fill(lines.replace('\t30\t', '\t9999\t'));
  await click(page, '核对清单');
  await page.locator('[data-sheet-errors="1"]').waitFor();
  assert.equal(await page.getByRole('button', { name: '提交整份清单' }).isDisabled(), true);
  await paste.fill(lines);
  await click(page, '核对清单');
  await page.locator('[data-sheet-errors="0"]').waitFor();
  await click(page, '提交整份清单');
  await page.locator('[data-imported="3"]').waitFor();
}

export async function journey(page, origin, phase) {
  await page.goto(origin);
  await phase('catalog');
  await open(page, '查看 P-021');
  await phase('check');
  assert.equal(await page.locator('[data-decision-state]').getAttribute('data-decision-state'), 'blocked');
  assert.equal(await page.getByLabel('处置结果').locator('[value="release"]').count(), 0);
  await sign(page, 'hold', '备用仪过期，等待复测', 1);

  await open(page, '检测录入');
  await retest(page);
  await phase('input', 'retest');
  await open(page, '清单导入');
  await importReadings(page);
  await phase('sheet');
  await open(page, '放行核对');
  await page.locator('[data-decision-state="eligible"]').waitFor();
  assert.match(await page.locator('[data-decision-state]').textContent(), /完整样件 4\/3/);
  await sign(page, 'release', '有效复测且两箱检查齐全', 2);
  await phase('check', 'release');

  await open(page, '签发档案');
  await phase('archive');
  assert.equal(await page.locator('[data-frozen-reading]').count(), 13);
  const newest = await page.locator('[data-digest]').getAttribute('data-digest');
  await click(page, '核查 #10');
  await page.locator('[data-proof="10"]').waitFor();
  assert.match(await page.locator('[data-proof="10"]').textContent(), /备用仪已过期/);
  await click(page, '查看原读数 #7');
  await page.locator('[data-proof="7"]').waitFor();
  const trace = await page.locator('[data-proof="7"]').textContent();
  assert.match(trace, /在本次签发前已被替代/);
  const report = await csv(page);
  assert.equal(report.filename, 'P-021-2.csv');
  assert.match(report.body, /P-021,2,release,T3,B,thickness,10,1009/);
  await click(page, '比较结论');
  await page.locator('[data-comparison="1:2"]').waitFor();
  assert.equal(await page.locator('[data-change]').count(), 4);
  await phase('archive', 'compare');
  await open(page, '结论 #1');
  await page.locator('[data-frozen="1"]').waitFor();
  const original = await page.locator('[data-digest]').getAttribute('data-digest');
  assert.notEqual(original, newest);
  assert.equal(await page.locator('[data-frozen-reading]').count(), 9);
  await click(page, '核查 #7');
  await page.locator('[data-proof="7"]').waitFor();
  const oldTrace = await page.locator('[data-proof="7"]').textContent();
  assert.match(oldTrace, /设备超出有效期/);
  assert.equal(await page.getByRole('button', { name: '查看复测 #10' }).count(), 0);

  await open(page, '查看这版读数分布');
  await phase('chart');
  await page.locator('[data-series="thickness"][data-evidence="9"]').waitFor();
  const oldPoints = await page.locator('[data-point]').allTextContents();
  assert.match(oldPoints.at(-1), /设备超出有效期/);
  const oldImage = await picture(page);
  await page.getByLabel('证据范围').selectOption('2');
  await page.locator('[data-series="thickness"][data-evidence="13"]').waitFor();
  const recent = await page.locator('[data-point]').allTextContents();
  assert.equal(recent.length, 4);
  const newImage = await picture(page);
  assert.notEqual(oldImage, newImage);
  await phase('chart', 'switch-evidence');
  const selected = page.getByLabel('定位一条读数');
  await selected.press('End');
  await page.locator('[data-focus-reading="11"]').waitFor();
  await open(page, '核查签发时的读数');
  await page.locator('[data-proof="11"]').waitFor();
  await phase('archive', 'confirm-plot-evidence');
  return { newest, original, trace, oldTrace, oldPoints, recent, oldImage, newImage, csv: digest(report.body) };
}

export async function narrow(page, origin, phase) {
  await page.goto(origin + '?id=P-022&view=check');
  await phase('check');
  const status = await page.locator('[data-decision-state]').getAttribute('data-decision-state');
  assert.equal(status, 'incomplete');
  await open(page, '读数分布');
  await page.locator('[data-series="thickness"]').waitFor();
  const readings = await page.locator('[data-point]').allTextContents();
  await page.getByLabel('数值指标').selectOption('distortion');
  await page.locator('[data-series="distortion"]').waitFor();
  const alternate = await page.locator('[data-point]').allTextContents();
  assert.match(readings[0], /763/);
  assert.match(alternate[0], /20/);
  const control = page.getByLabel('数值指标');
  await page.route('**/api/distribution?*', async route => {
    const metric = new URL(route.request().url()).searchParams.get('metric');
    if (metric === 'thickness') {
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    await route.continue();
  });
  await control.selectOption('thickness');
  await control.selectOption('distortion');
  await page.locator('[data-series="distortion"]').waitFor();
  await page.waitForLoadState('networkidle');
  assert.deepEqual(await page.locator('[data-point]').allTextContents(), alternate);
  await phase('chart');
  return { status, readings, alternate };
}

async function measure(page, unit, metric, value, reason) {
  assert.equal(await page.getByLabel('样件').inputValue(), unit);
  assert.equal(await page.getByLabel('检测项目').inputValue(), metric);
  await page.getByLabel('检测设备').selectOption({ thickness: 'gauge', distortion: 'flat', visual: 'lens' }[metric]);
  if (metric === 'visual') await page.getByLabel('读数').selectOption(value);
  else await page.getByLabel('读数', { exact: true }).fill(value);
  if (reason) await page.getByLabel('实测依据').fill(reason);
  await page.getByLabel('检验员').fill('何工');
  await page.getByLabel('检测时间（UTC）').fill('2026-12-09T09:00');
  await click(page, '登记检测');
  await page.locator('[data-finding="' + unit + ':' + metric + '"][data-status="pass"]').waitFor();
}

export async function rework(page, origin, phase) {
  await page.goto(origin + '?view=rework&id=P-026-R1');
  await page.locator('[data-entry]').waitFor();
  assert.equal(await page.locator('[data-next]').getAttribute('data-next'), 'T1:distortion');
  assert.equal(await page.getByLabel('样件').inputValue(), 'T1');
  assert.equal(await page.getByLabel('检测项目').inputValue(), 'distortion');
  await phase('rework', 'entry');

  await page.locator('[data-finding="T2:thickness"][data-status="pass"]').waitFor();
  assert.match(await page.locator('[data-finding="T2:thickness"]').textContent(), /沿用 原批#4/);
  assert.match(await page.locator('[data-finding="T4:thickness"]').textContent(), /原批已更正（#10→#14）/);
  assert.match(await page.locator('[data-finding="T1:thickness"]').textContent(), /当次 #1/);
  assert.match(await page.locator('[data-finding="T3:thickness"]').textContent(), /待换件凭证/);

  await page.getByLabel('凭证编号').fill('V-501');
  await page.getByLabel('经办人').fill('物流组');
  await page.getByLabel('更换时间（UTC）').fill('2026-12-08T09:00');
  await click(page, '登记换件凭证');
  await page.locator('[data-voucher="T3"]').waitFor();
  assert.match(await page.locator('[data-finding="T3:thickness"]').textContent(), /待新件实测/);
  assert.match(await page.locator('[data-attributed="T3"]').textContent(), /保留读数：#2 → 原实物/);
  await phase('rework', 'voucher');

  await measure(page, 'T1', 'distortion', '20');
  await measure(page, 'T1', 'visual', 'clear');
  await measure(page, 'T2', 'distortion', '21');
  await measure(page, 'T2', 'visual', 'clear');
  await measure(page, 'T3', 'thickness', '758', '更换后实测新件');
  await measure(page, 'T3', 'distortion', '19');
  await measure(page, 'T3', 'visual', 'clear');
  await measure(page, 'T4', 'thickness', '757');
  await measure(page, 'T4', 'distortion', '22');
  await measure(page, 'T4', 'visual', 'clear');
  await page.locator('[data-next=""]').waitFor();
  await phase('rework', 'measure');

  await page.getByLabel('处置结果').selectOption('release');
  await page.getByLabel('质量负责人').fill('周工');
  await page.getByLabel('签发说明').fill('返工复核完成，新件实测合格');
  await click(page, '签发返工结论');
  await page.locator('[data-rework-signed="1"]').waitFor();
  await phase('rework-archive', 'sign');
  assert.equal(await page.locator('[data-frozen]').count(), 13);
  await click(page, '核查 当次#7');
  await page.locator('[data-proof="session:7"]').waitFor();
  assert.match(await page.locator('[data-proof="session:7"]').textContent(), /更换件 · 凭证 V-501/);
  await click(page, '核查 沿用#4');
  await page.locator('[data-proof="carry:4"]').waitFor();
  const carryProof = await page.locator('[data-proof="carry:4"]').textContent();
  assert.match(carryProof, /原批 P-026 · 原签发 #1/);
  assert.match(carryProof, /确认实物 原实物/);
  assert.match(carryProof, /同号读数确认不同实物/);
  const originalProof = await (await page.request.get(origin + '/api/evidence?id=P-026&number=1&reading=7')).json();
  const sessionProof = await (await page.request.get(origin + '/api/rework-evidence?id=P-026-R1&number=1&origin=session&reading=7')).json();
  assert.equal(originalProof.entry.value, 760);
  assert.equal(sessionProof.entry.value, 758);
  assert.equal(sessionProof.item, 'replacement');
  await phase('rework-archive', 'evidence');
  return { carryProof, sessionItem: sessionProof.item, originalValue: originalProof.entry.value };
}
