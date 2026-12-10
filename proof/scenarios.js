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

const RW_BATCH = 'P-023';
const RW_ID = 'RW-P023-01';

async function rwPost(page, path, data, request) {
  return page.evaluate(async ({ path, data, request }) => {
    const response = await fetch('/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'P-023', request, data }),
    });
    return { status: response.status, body: await response.json() };
  }, { path, data, request });
}

async function rwMeasure(page, key, value, at, analyst) {
  await page.locator('[data-item-action="' + key + '"]').click();
  const metric = key.split(':')[1];
  await page.getByLabel('检测设备').selectOption(metric === 'visual' ? 'lens' : metric === 'distortion' ? 'flat' : 'gauge');
  const reading = page.getByLabel('读数', { exact: true });
  if (metric === 'visual') await reading.selectOption(value);
  else await reading.fill(String(value));
  await page.getByLabel('检验员').fill(analyst);
  await page.getByLabel('检测时间（UTC）').fill(at);
  await page.locator('[data-rework-register]').click();
}

// 窄屏弱网验收：从既有沿用又有待核项目的返工直达页进入，完成凭证核对、实物核查、检测与签发。
export async function rework(page, origin, phase) {
  // 1) 现场从原放行签发 #1 创建一次返工（建单过程在直达页计量之前完成）。
  await page.goto(origin + '/?view=rework&new=1&id=' + RW_BATCH);
  await page.locator('[data-rework-create]').waitFor();
  assert.equal(await page.getByLabel('原签发号').inputValue(), '1');
  await page.locator('[data-source-material]').filter({ hasText: 'MAT-CERT-20261129-03' }).waitFor();
  await page.getByLabel('实际工序 T3').selectOption('replaced');
  await page.locator('[data-serial="T3"]').fill('SN-CV-2612-0317');
  await page.getByLabel('实际工序 T4').selectOption('multi');
  await page.getByLabel('返工经办人').fill('林工');
  await page.getByLabel('返工原因').fill('表面返工后按实际工序与实物复核');
  await page.locator('[data-rework-create-submit]').click();
  await page.locator('[data-rw-id="' + RW_ID + '"]').waitFor();

  // 2) 检验员从返工直达页重新进入；计量到“录入动作及其有效依据可用”为止。
  await page.goto(origin + '/?view=rework&id=' + RW_BATCH + '&rw=' + RW_ID);
  await page.locator('[data-rework-ready]').waitFor();
  assert.equal(await page.locator('[data-next-action]').getAttribute('data-next-action'), 'T1:distortion');
  assert.match(await page.locator('[data-rw-id]').first().textContent(), /RW-P023-01/);
  assert.match(await page.locator('[data-material]').first().textContent(), /MAT-CERT-20261129-03/);
  const t1Thickness = page.locator('[data-item-card="T1:thickness"]');
  assert.equal(await t1Thickness.getAttribute('data-basis-reading'), '1');
  assert.match(await t1Thickness.textContent(), /760/);
  assert.match(await t1Thickness.textContent(), /P023-T1/);
  const t2Thickness = page.locator('[data-item-card="T2:thickness"]');
  assert.equal(await t2Thickness.getAttribute('data-basis-reading'), '4');
  assert.match(await t2Thickness.textContent(), /755/);
  assert.ok(await page.locator('[data-item-action="T1:distortion"]').count());
  await phase('rework', 'entry');

  // 3) 换件凭证送达前，先在 T3（已更换新实物）登记厚度结果；结果保留但待凭证核对归属。
  await rwMeasure(page, 'T3:thickness', 768, '2026-12-10T09:05', '林工');
  await page.locator('[data-item-card="T3:thickness"][data-rw-reading="1"]').waitFor();
  await phase('rework', 'early');

  // 4) 打开实物/凭证/签发面板（懒加载分块，不计入直达页 17 KiB 关口）。
  await page.locator('[data-workbench-open]').click();
  await page.locator('[data-objects]').waitFor();
  await phase('rework', 'workbench');

  // 5) 同次办理中收到影响 T3 一件实物的换件凭证；响应须在 3 KiB 内给出影响与可继续检查。
  await page.locator('[data-cert-no]').fill('HC-2612-07');
  await page.locator('[data-cert-by]').fill('陆凭证');
  await page.locator('[data-cert-submit="O3"]').click();
  const impact = page.locator('[data-replace-impact][data-cert="HC-2612-07"]');
  await impact.waitFor();
  const continuable = await impact.locator('[data-continuable]').getAttribute('data-continuable');
  assert.equal(continuable.split(',').length, 10);
  assert.ok((await impact.locator('[data-affect-key="T3:thickness"]').getAttribute('data-verdict')) === 'same-object');
  assert.match(await impact.textContent(), /先登 RW #1/);
  assert.ok(await page.locator('[data-continue-key="T1:distortion"]').count());
  await phase('rework', 'cert');

  // 6) 另一工位已在返工件上独立检完 T2 厚度；原批经办人随后登记更正，替代被引用的原读数 #4。
  const current = await page.evaluate(async rwId =>
    (await fetch('/api/rework?id=P-023&rw=' + rwId)).json(), RW_ID);
  const independent = await rwPost(page, 'rework-reading', {
    rw: RW_ID, expected: current.rev, key: 'T2:thickness', instrument: 'gauge',
    at: '2026-12-10T09:12:00.000Z', value: 757, analyst: '秦工', station: '第二工位',
  }, 'rw-indep-t2-th-01');
  assert.equal(independent.status, 201);
  assert.equal(independent.body.result.reading.rid, 2);
  const correction = await rwPost(page, 'correction', {
    reading: 4, at: '2026-12-10T09:15:00.000Z', by: '何经办',
    reason: '原批 T2 厚度读数誊号错误，该读数应更正为 758', value: 758,
  }, 'rw-corr-c1-001');
  assert.equal(correction.status, 201);
  await page.locator('[data-refresh]').click();
  const t2After = page.locator('[data-item-card="T2:thickness"]');
  await page.locator('[data-item-card="T2:thickness"][data-correction="C1"]').waitFor();
  assert.equal(await t2After.getAttribute('data-correction'), 'C1');
  assert.equal(await t2After.getAttribute('data-rw-reading'), '2');
  const t2Text = await t2After.textContent();
  assert.match(t2Text, /替代引用 #4/);
  assert.match(t2Text, /须重核|不受牵连/);
  assert.match(t2Text, /独立 RW #2/);
  assert.match(t2Text, /秦工/);
  await phase('rework', 'correction');

  // 7) 完成四件实物核查（工作台本地重渲染，保留核查进度）。
  await page.locator('[data-workbench-open]').click();
  await page.locator('[data-objects]').waitFor();
  for (const oid of ['O1', 'O2', 'O3', 'O4']) {
    await page.getByLabel('实物核查人').fill('林工');
    await page.locator('[data-object-check="' + oid + '"]').click();
    await page.locator('[data-object-ok="' + oid + '"]').waitFor();
  }
  assert.equal(await page.locator('[data-objects]').getAttribute('data-objects-checked'), '4');
  assert.match(await page.locator('[data-object-card="O3"]').textContent(), /HC-2612-07/);
  await page.locator('[data-refresh]').click();
  await page.locator('[data-items][data-objects-checked="4"]').waitFor();
  await phase('rework', 'objects');

  // 8) 完成其余当次检测（9 项），逐项等待提交与整页核对完成，避免乐观版本竞争。
  const remaining = [
    ['T1:distortion', 12, '2026-12-10T09:20'],
    ['T1:visual', 'clear', '2026-12-10T09:21'],
    ['T2:distortion', 11, '2026-12-10T09:22'],
    ['T2:visual', 'clear', '2026-12-10T09:23'],
    ['T3:distortion', 19, '2026-12-10T09:24'],
    ['T3:visual', 'clear', '2026-12-10T09:25'],
    ['T4:thickness', 764, '2026-12-10T09:26'],
    ['T4:distortion', 14, '2026-12-10T09:27'],
    ['T4:visual', 'clear', '2026-12-10T09:28'],
  ];
  let expectedRid = 3;
  for (const [key, value, at] of remaining) {
    await rwMeasure(page, key, value, at, '林工');
    await page.locator('[data-item-card="' + key + '"][data-rw-reading="' + expectedRid + '"]').waitFor();
    expectedRid += 1;
  }
  await page.locator('[data-next-action="done"]').waitFor();
  await phase('rework', 'measure');

  // 9) 签发返工：release 选项仅在全部项目与实物核查满足后出现。
  await page.locator('[data-workbench-open]').click();
  const signForm = page.locator('[data-rw-sign-form]');
  await signForm.waitFor();
  assert.equal(await signForm.getByLabel('处置结果').locator('[value="release"]').count(), 1);
  await signForm.getByLabel('处置结果').selectOption('release');
  await signForm.getByLabel('返工负责人').fill('林工');
  await signForm.getByLabel('返工签发说明').fill('单一表面厚度沿用原签发证据；T3 更换件经凭证核对；T2 更正项以第二工位独立实测为准');
  await page.locator('[data-rw-sign]').click();
  await page.locator('[data-rw-signed="' + RW_ID + '"]').waitFor();
  const digest = await page.locator('[data-rw-digest]').first().getAttribute('data-rw-digest');
  assert.match(digest, /^[0-9a-f]{64}$/);
  await phase('rework', 'sign');

  // 10) 签发后新旧凭据都可查；同名样件/同号读数在项目内辨明确认的是不同实物。
  await page.locator('[data-trace-open]').click();
  await page.locator('[data-trace-q]').waitFor();
  await page.locator('[data-trace-q]').fill('T3');
  await page.locator('[data-trace-search]').click();
  const t3Group = page.locator('[data-trace-group="T3:thickness"]');
  await t3Group.locator('[data-trace-match][data-scope="original"]').waitFor();
  await t3Group.locator('[data-trace-match][data-scope="rework"]').waitFor();
  const t3Pids = await t3Group.locator('[data-trace-match]').evaluateAll(nodes => nodes.map(node => node.dataset.physical));
  assert.ok(t3Pids.includes('P023-T3'));
  assert.ok(t3Pids.includes('P023-T3-NEW'));
  assert.match(await t3Group.textContent(), /HC-2612-07/);
  assert.match(await t3Group.textContent(), /P-023-1/);

  await page.locator('[data-trace-q]').fill('1');
  await page.locator('[data-trace-search]').click();
  const t1Group = page.locator('[data-trace-group="T1:thickness"]');
  await t1Group.locator('[data-trace-match][data-scope="original"][data-reading="1"]').waitFor();
  assert.match(await t1Group.textContent(), /P023-T1/);
  const sameNumberT3 = page.locator('[data-trace-group="T3:thickness"]');
  await sameNumberT3.locator('[data-trace-match][data-scope="rework"][data-reading="1"]').waitFor();
  assert.match(await sameNumberT3.textContent(), /P023-T3-NEW/);
  await phase('rework', 'trace');

  // 11) 原签发材料与返工签发归属在服务端均可复查。
  const original = await page.evaluate(async () => (await fetch('/api/decision?id=P-023&number=1')).json());
  assert.equal(original.material.cert, 'MAT-CERT-20261129-03');
  const reworkView = await page.evaluate(async rwId =>
    (await fetch('/api/rework?id=P-023&rw=' + rwId)).json(), RW_ID);
  assert.equal(reworkView.rel.d, digest);
  assert.equal(reworkView.rel.sd, original.digest);
  assert.equal(reworkView.eval.state, 'eligible');
  return { rwId: RW_ID, digest, t3Pids };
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
