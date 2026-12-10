import { checks, profiles, sampleBox } from '../lot/catalog.js';
import { instruments, unitSpec } from '../qualification/readings.js';
import { integer, requireTruth, str } from '../qualification/values.js';
import { decisionAt, seal } from './releases.js';

export const REWORK_ID = /^RW-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const METRICS = Object.keys(checks);
const PROCESSES = Object.freeze({
  single: { label: '仅单一表面处理', same: true },
  multi: { label: '多表面或整体处理', same: true },
  replaced: { label: '整件更换', same: false },
});

function compactBatch(id) {
  return id.replace(/[^A-Za-z0-9]/g, '');
}

function optionalText(value, max, label) {
  if (value == null || value === '') return null;
  return str(value, max, label);
}

function readValue(metric, value) {
  if (metric === 'visual') {
    requireTruth(['clear', 'mark'].includes(value), 'value', '外观只能登记无瑕疵或有瑕疵');
    return value;
  }
  return integer(value, 0, 3000, '测量读数');
}

function metricStatus(metric, value, valid, spec) {
  if (!valid) return 'uncalibrated';
  const good = metric === 'visual' ? value === 'clear' :
    value >= spec[metric].min && value <= spec[metric].max;
  return good ? 'pass' : 'outlier';
}

export function findRework(file, id) {
  const found = file.reworks?.find(row => row.id === id);
  requireTruth(found, 'rework', '未找到该返工单', 404);
  return found;
}

function sourceMaps(source) {
  const active = new Map();
  for (const unit of source.evaluation.units) {
    for (const finding of unit.findings) active.set(unit.unit + ':' + finding.metric, finding);
  }
  const rows = new Map(source.readings.map(row => [row.id, row]));
  return { active, rows };
}

export function createRework(info, file, raw, at) {
  requireTruth(profiles[info.profile].units, 'profile', '产品规则不存在', 500);
  requireTruth(info.profile === 'cover', 'rework-profile', '只有设备罩件批次可创建返工', 422);
  const number = integer(Number(raw.number), 1, 999999, '原签发号');
  const source = decisionAt(file, number);
  requireTruth(source.batch === info.id, 'decision', '原签发不属于该批次', 404);
  requireTruth(source.outcome === 'release', 'source-release', '只能从已放行的原签发创建返工', 422);
  const inspector = str(raw.inspector, 28, '返工经办人');
  const reason = str(raw.reason, 160, '返工原因');
  const requestedId = optionalText(raw.id, 40, '返工单号');
  const id = requestedId ?? ('RW-' + compactBatch(info.id) + '-' + String(file.reworks.length + 1).padStart(2, '0'));
  requireTruth(REWORK_ID.test(id), 'rework-id', '返工单号格式无效');
  requireTruth(!file.reworks.some(row => row.id === id), 'rework-exists', '返工单号已存在', 409);
  requireTruth(Array.isArray(raw.objects) && raw.objects.length === profiles[info.profile].units.length,
    'objects', '须按全部样件号位登记实际工序与实物', 422);

  const { active, rows } = sourceMaps(source);
  const compact = compactBatch(info.id);
  const objects = profiles[info.profile].units.map((slot, index) => {
    const input = raw.objects.find(row => row && row.slot === slot);
    requireTruth(input, 'objects', '缺少样件 ' + slot + ' 的实物工序', 422);
    const process = PROCESSES[input.process];
    requireTruth(process, 'process', '实际工序只能是单一表面、多表面或整件更换', 422);
    const box = sampleBox(slot);
    const oldPhysicalId = compact + '-' + slot;
    if (input.process === 'replaced') {
      const serial = str(input.serial, 40, '更换件编号');
      const newPhysicalId = optionalText(input.physicalId, 48, '新实物标识') ?? oldPhysicalId + '-NEW';
      return { oid: 'O' + (index + 1), slot, box, physicalId: newPhysicalId, serial,
        sameAsOriginal: false, process: input.process, processLabel: process.label,
        surface: optionalText(input.surface, 40, '处理表面'),
        title: str(input.title ?? process.label, 60, '工序说明'),
        checked: false, checkedAt: null, checker: null, checkNote: null,
        replacement: { certNo: null, at: null, by: null, serial, oldPhysicalId, newPhysicalId } };
    }
    return { oid: 'O' + (index + 1), slot, box, physicalId: oldPhysicalId,
      serial: optionalText(input.serial, 40, '实物编号'), sameAsOriginal: true,
      process: input.process, processLabel: process.label,
      surface: optionalText(input.surface, 40, '处理表面'),
      title: str(input.title ?? process.label, 60, '工序说明'),
      checked: false, checkedAt: null, checker: null, checkNote: null, replacement: null };
  });
  const seen = new Set();
  for (const row of raw.objects) {
    requireTruth(row && profiles[info.profile].units.includes(row.slot), 'objects', '存在不属于本批的样件号位', 422);
    requireTruth(!seen.has(row.slot), 'objects', '样件 ' + row.slot + ' 重复登记', 422);
    seen.add(row.slot);
  }

  const items = [];
  for (const slot of profiles[info.profile].units) {
    const object = objects.find(row => row.slot === slot);
    for (const metric of METRICS) {
      const key = slot + ':' + metric;
      const finding = active.get(key);
      const original = finding ? rows.get(finding.id) : null;
      let carry = null;
      const carryable = object.sameAsOriginal && object.process === 'single' && metric === 'thickness' &&
        original && original.valid && finding.status === 'pass';
      if (carryable) {
        carry = { scope: 'original', batch: info.id, number: source.number, digest: source.digest,
          readingId: original.id, value: original.value, instrument: original.instrument, at: original.at,
          valid: true, status: 'pass', physicalId: object.physicalId,
          reason: '确知为同一实物且只改动单一表面，厚度证据仍适用' };
      }
      items.push({ key, slot, metric, oid: object.oid, physicalId: object.physicalId, carry,
        readings: [] });
    }
  }

  const rw = { id, batch: info.id, sourceNumber: source.number, sourceDigest: source.digest,
    sourceOutcome: source.outcome, material: source.material ?? null,
    createdAt: at, createdBy: inspector, reason, rev: 0, readingSeq: 0, objects, items, release: null };
  file.reworks.push(rw);
  return { id: rw.id, rev: rw.rev,
    carried: items.filter(item => item.carry).map(item => item.key),
    pending: items.filter(item => !item.carry).map(item => item.key) };
}

function publicReading(row) {
  return { rid: row.rid, key: row.key, slot: row.slot, metric: row.metric, objectId: row.objectId,
    instrument: row.instrument, at: row.at, valid: row.valid, value: row.value,
    analyst: row.analyst, station: row.station ?? null, note: row.note ?? null };
}

function correctionFor(file, item) {
  if (!item.carry) return null;
  return file.corrections?.find(row => row.readingId === item.carry.readingId) ?? null;
}

export function projectRework(info, file, rw) {
  const spec = profiles[info.profile];
  const correctionById = new Map((file.corrections ?? []).map(row => [row.readingId, row]));
  const items = rw.items.map(item => {
    const correction = item.carry ? correctionById.get(item.carry.readingId) ?? null : null;
    const last = item.readings.at(-1) ?? null;
    let state;
    let status;
    let blocker = null;
    if (last) {
      state = 'measured';
      status = metricStatus(item.metric, last.value, last.valid, spec);
      if (status !== 'pass') blocker = { key: item.key, slot: item.slot, metric: item.metric,
        status, source: 'rework', reason: last.valid ? '当次实测超出规格' : '所用设备超出有效期' };
    } else if (item.carry) {
      if (correction) {
        state = 'recheck';
        status = 'recheck';
        blocker = { key: item.key, slot: item.slot, metric: item.metric, status: 'recheck',
          source: 'correction', correctionId: correction.id,
          reason: '原批更正 ' + correction.id + ' 替代了返工引用的原读数 #' + correction.readingId +
            '：' + correction.reason };
      } else {
        state = 'carry';
        status = item.carry.status;
        if (status !== 'pass') blocker = { key: item.key, slot: item.slot, metric: item.metric,
          status, source: 'original' };
      }
    } else {
      state = 'pending';
      status = 'missing';
      blocker = { key: item.key, slot: item.slot, metric: item.metric, status: 'missing',
        source: 'rework', reason: '尚无当次实测' };
    }
    return { key: item.key, slot: item.slot, metric: item.metric, oid: item.oid,
      box: rw.objects.find(object => object.oid === item.oid)?.box ?? null,
      physicalId: item.physicalId, state, status, blocker,
      carry: item.carry ? { ...item.carry } : null,
      correction: correction ? { id: correction.id, readingId: correction.readingId, at: correction.at,
        by: correction.by, reason: correction.reason, value: correction.value } : null,
      active: last ? publicReading(last) : null,
      reads: item.readings.map(publicReading) };
  });

  const blockers = items.map(item => item.blocker).filter(Boolean);
  const hard = blockers.filter(row => ['outlier', 'uncalibrated', 'recheck'].includes(row.status));
  const missing = blockers.filter(row => row.status === 'missing');
  const state = hard.length ? 'blocked' : missing.length ? 'incomplete' : 'eligible';
  const satisfied = items.filter(item => item.status === 'pass').length;
  const objectsOk = rw.objects.filter(object => object.checked).length;
  const certPending = rw.objects.filter(object => object.replacement && !object.replacement.certNo).length;
  const nextItem = items.find(item => item.status !== 'pass') ?? null;
  const next = nextItem ? { key: nextItem.key, slot: nextItem.slot, metric: nextItem.metric,
    status: nextItem.status, state: nextItem.state } : null;

  return {
    id: rw.id, batch: info.id, title: info.title, profile: info.profile,
    source: { number: rw.sourceNumber, label: info.id + '-' + rw.sourceNumber,
      outcome: rw.sourceOutcome, digest: rw.sourceDigest, material: rw.material ?? null },
    createdAt: rw.createdAt, createdBy: rw.createdBy, reason: rw.reason, rev: rw.rev,
    instruments: Object.entries(instruments).map(([key, device]) => ({ key, name: device.name,
      metric: device.metric, until: device.until })),
    objects: rw.objects.map(object => ({ oid: object.oid, slot: object.slot, box: object.box,
      pid: object.physicalId, serial: object.serial, same: object.sameAsOriginal,
      process: object.process, processLabel: object.processLabel, surface: object.surface,
      title: object.title, checked: object.checked, checkedAt: object.checkedAt,
      checker: object.checker, checkNote: object.checkNote,
      cert: object.replacement ? { no: object.replacement.certNo, at: object.replacement.at,
        by: object.replacement.by, serial: object.replacement.serial,
        oldPid: object.replacement.oldPhysicalId, newPid: object.replacement.newPhysicalId } : null })),
    items, next,
    evaluation: { state, blockers, satisfied, total: items.length, objectsOk, objectsTotal: rw.objects.length,
      certPending },
    release: rw.release ? { id: rw.release.id, number: rw.release.number, at: rw.release.at,
      inspector: rw.release.inspector, note: rw.release.note, outcome: rw.release.outcome,
      digest: rw.release.digest, sourceDigest: rw.release.sourceDigest } : null,
  };
}

export function checkObject(info, file, raw, at) {
  const rw = findRework(file, str(raw.rw, 40, '返工单号'));
  requireTruth(raw.expected === rw.rev, 'stale', '返工单已变化，请重新核对', 409, { rev: rw.rev });
  const object = rw.objects.find(row => row.oid === raw.oid);
  requireTruth(object, 'object', '未找到该实物核查项', 404);
  requireTruth(!object.checked, 'checked', '该实物已完成核查', 409);
  const checker = str(raw.checker, 28, '实物核查人');
  object.checked = true;
  object.checkedAt = at;
  object.checker = checker;
  object.checkNote = optionalText(raw.note, 120, '核查备注');
  rw.rev += 1;
  return { id: rw.id, rev: rw.rev, oid: object.oid, checked: true };
}

export function captureReworkReading(info, file, raw, at) {
  const rw = findRework(file, str(raw.rw, 40, '返工单号'));
  requireTruth(raw.expected === rw.rev, 'stale', '返工单已变化，请重新核对', 409, { rev: rw.rev });
  const item = rw.items.find(row => row.key === raw.key);
  requireTruth(item, 'item', '返工项目不存在', 404);
  const spec = unitSpec(info, { unit: item.slot, metric: item.metric,
    instrument: raw.instrument, at: raw.at }, at);
  const value = readValue(item.metric, raw.value);
  const analyst = str(raw.analyst, 28, '检验员');
  const objectId = optionalText(raw.objectId, 48, '被测实物标识') ?? item.physicalId;
  requireTruth(rw.objects.some(object => object.physicalId === objectId), 'object',
    '检测结果只能登记到本返工单确认的实物');
  rw.readingSeq += 1;
  const row = { rid: rw.readingSeq, key: item.key, slot: item.slot, metric: item.metric,
    objectId, ...spec, value, analyst, station: optionalText(raw.station, 40, '检测工位'),
    note: optionalText(raw.note, 120, '检测备注') };
  item.readings.push(row);
  rw.rev += 1;
  return { id: rw.id, rev: rw.rev, reading: publicReading(row) };
}

export function registerReplacement(info, file, raw, at) {
  const rw = findRework(file, str(raw.rw, 40, '返工单号'));
  requireTruth(raw.expected === rw.rev, 'stale', '返工单已变化，请重新核对', 409, { rev: rw.rev });
  const object = rw.objects.find(row => row.oid === raw.oid);
  requireTruth(object && object.replacement, 'replacement', '该号位没有登记更换实物', 404);
  const replacement = object.replacement;
  requireTruth(!replacement.certNo, 'cert-duplicate', '该更换件凭证已登记', 409);
  const certNo = str(raw.certNo, 40, '换件凭证号');
  const by = str(raw.by, 28, '凭证送达人');
  let certAt = at;
  if (raw.at != null && raw.at !== '') {
    requireTruth(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(raw.at), 'time', '请提供精确的 UTC 时间');
    requireTruth(Date.parse(raw.at) <= Date.parse(at), 'time', '凭证时间不能晚于本次登记');
    certAt = raw.at;
  }
  replacement.certNo = certNo;
  replacement.at = certAt;
  replacement.by = by;
  if (raw.serial != null && String(raw.serial).trim()) replacement.serial = str(raw.serial, 40, '更换件编号');

  const affected = [];
  const retained = [];
  for (const item of rw.items.filter(row => row.oid === object.oid)) {
    let verdict = 'pending';
    let reading = null;
    const last = item.readings.at(-1);
    if (last) {
      reading = last.rid;
      if (last.objectId === replacement.newPhysicalId) verdict = 'same-object';
      else if (last.objectId === replacement.oldPhysicalId) verdict = 'old-object';
      else verdict = 'other-object';
      if (verdict === 'same-object') retained.push({ rid: last.rid, key: item.key, pid: last.objectId, verdict });
    }
    affected.push({ key: item.key, verdict, reading });
  }
  const affectedKeys = new Set(affected.map(row => row.key));
  const continuable = rw.items.filter(item => !affectedKeys.has(item.key)).map(item => item.key);
  for (const row of affected.filter(entry => entry.verdict === 'same-object')) {
    if (!continuable.includes(row.key)) continuable.push(row.key);
  }
  rw.rev += 1;
  return { id: rw.id, rev: rw.rev, oid: object.oid, certNo,
    confirmed: { oldPid: replacement.oldPhysicalId, newPid: replacement.newPhysicalId, serial: replacement.serial },
    affected, retained, continuable };
}

export function registerCorrection(info, file, raw, at) {
  const readingId = integer(Number(raw.reading), 1, 999999, '被更正读数编号');
  const target = file.readings.find(row => row.id === readingId);
  requireTruth(target, 'reading', '原批没有这条读数，无法登记更正', 404);
  const by = str(raw.by, 28, '原批经办人');
  const reason = str(raw.reason, 160, '更正说明');
  let value = null;
  if (raw.value != null && raw.value !== '') value = readValue(target.metric, raw.value);
  let correctedAt = at;
  if (raw.at != null && raw.at !== '') {
    requireTruth(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(raw.at), 'time', '请提供精确的 UTC 时间');
    correctedAt = raw.at;
  }
  const correction = { id: 'C' + String(file.corrections.length + 1), readingId, at: correctedAt,
    by, reason, value };
  file.corrections.push(correction);
  return correction;
}

export function signRework(info, file, raw, at) {
  const rw = findRework(file, str(raw.rw, 40, '返工单号'));
  requireTruth(raw.expected === rw.rev, 'stale', '返工单证据已变化，请重新核对', 409, { rev: rw.rev });
  requireTruth(!rw.release, 'signed', '该返工已有正式签发', 409);
  requireTruth(['release', 'hold'].includes(raw.outcome), 'outcome', '请选择放行或隔离');
  const view = projectRework(info, file, rw);
  if (raw.outcome === 'release') {
    requireTruth(view.evaluation.state === 'eligible', 'blocked', '返工项目或实物核查尚未全部满足', 422,
      { state: view.evaluation.state, blockers: view.evaluation.blockers });
    const unchecked = rw.objects.filter(object => !object.checked).map(object => object.oid);
    requireTruth(!unchecked.length, 'objects', '实物核查未完成：' + unchecked.join('、'), 422, { unchecked });
    const certMissing = rw.objects.filter(object => object.replacement && !object.replacement.certNo)
      .map(object => object.oid);
    requireTruth(!certMissing.length, 'cert', '更换件凭证未核对：' + certMissing.join('、'), 422, { certMissing });
  }
  const payload = { kind: 'rework-release', id: rw.id, batch: info.id,
    number: rw.release ? rw.release.number + 1 : 1, sourceNumber: rw.sourceNumber,
    sourceDigest: rw.sourceDigest, material: rw.material ?? null, at,
    outcome: raw.outcome, inspector: str(raw.inspector, 28, '返工负责人'),
    note: str(raw.note, 160, '返工签发说明'), evaluation: view.evaluation,
    objects: structuredClone(rw.objects), items: structuredClone(rw.items),
    corrections: structuredClone(file.corrections ?? []) };
  const decision = { ...payload, digest: seal(payload) };
  rw.release = decision;
  rw.rev += 1;
  return decision;
}

function compactMaterial(material) {
  if (!material) return null;
  return ['code', 'heat', 'cert', 'note'].map(key => material[key]).filter(Boolean).join(' · ');
}

// 窄网直达页的紧凑视图：只保留录入动作与有效依据所需字段，控制实传字节。
export function compactRework(view) {
  return {
    id: view.id,
    src: { l: view.source.label, o: view.source.outcome, m: compactMaterial(view.source.material) },
    at: view.createdAt, by: view.createdBy, why: view.reason, rev: view.rev, now: view.now ?? null,
    objs: view.objects.map(object => {
      const row = { o: object.oid, s: object.slot, b: object.box, p: object.pid, proc: object.process };
      if (object.serial) row.sn = object.serial;
      if (object.checked) { row.ok = 1; row.by = object.checker; row.at = object.checkedAt; }
      if (object.cert) {
        row.cn = object.cert.no ?? null;
        if (object.cert.no) { row.cby = object.cert.by; row.cat = object.cert.at; }
      }
      return row;
    }),
    items: view.items.map(item => {
      const row = { k: item.key, p: item.physicalId, st: item.state, z: item.status };
      if (item.carry) row.c = { r: item.carry.readingId, v: item.carry.value, ins: item.carry.instrument };
      if (item.correction) row.x = { id: item.correction.id, r: item.correction.readingId,
        why: item.correction.reason, ...(item.correction.value != null ? { v: item.correction.value } : {}) };
      if (item.active) row.a = { rid: item.active.rid, v: item.active.value, ins: item.active.instrument,
        at: item.active.at, by: item.active.analyst, ...(item.active.station ? { stn: item.active.station } : {}) };
      return row;
    }),
    next: view.next ? { k: view.next.key, z: view.next.status } : null,
    eval: { state: view.evaluation.state, ok: view.evaluation.satisfied, total: view.evaluation.total,
      oo: view.evaluation.objectsOk, ot: view.evaluation.objectsTotal },
    rel: view.release ? { out: view.release.outcome, by: view.release.inspector, at: view.release.at,
      d: view.release.digest, sd: view.release.sourceDigest } : null,
  };
}

export function reworkSummaries(file) {
  return file.reworks.map(rw => ({ id: rw.id, sourceNumber: rw.sourceNumber, createdAt: rw.createdAt,
    createdBy: rw.createdBy, reason: rw.reason, rev: rw.rev,
    carried: rw.items.filter(item => item.carry).length, items: rw.items.length,
    released: !!rw.release, outcome: rw.release?.outcome ?? null,
    releaseAt: rw.release?.at ?? null })).toReversed();
}

export function traceRework(info, file, rw, query) {
  const term = (query ?? '').trim().normalize('NFC');
  const numeric = /^\d{1,6}$/.test(term) ? Number(term) : null;
  const source = decisionAt(file, rw.sourceNumber);
  const sourceRows = new Map(source.readings.map(row => [row.id, row]));
  const sourceFinding = new Map();
  for (const unit of source.evaluation.units) for (const finding of unit.findings) {
    sourceFinding.set(unit.unit + ':' + finding.metric, finding);
  }
  const compact = compactBatch(info.id);
  const groups = new Map();
  const seenOriginal = new Set();
  function group(key, slot, metric) {
    if (!groups.has(key)) groups.set(key, { key, slot, metric, original: [], rework: [] });
    return groups.get(key);
  }
  function addOriginal(key, slot, metric, match) {
    const dedup = key + ':o:' + match.readingId;
    if (seenOriginal.has(dedup)) return;
    seenOriginal.add(dedup);
    group(key, slot, metric).original.push(match);
  }
  const slotMatches = slot => !term || slot.toUpperCase().includes(term.toUpperCase());
  const readingMatches = id => numeric !== null && id === numeric;

  for (const item of rw.items) {
    const cited = item.carry ? sourceRows.get(item.carry.readingId) : null;
    const slot = item.slot;
    const wantSlot = slotMatches(slot);
    const citedMatches = cited && (wantSlot || readingMatches(cited.id));
    if (citedMatches) {
      const finding = sourceFinding.get(item.key);
      const replaced = !!rw.objects.find(object => object.slot === slot && object.process === 'replaced');
      addOriginal(item.key, slot, item.metric, {
        scope: 'original', batch: info.id, releaseLabel: info.id + '-' + rw.sourceNumber,
        decisionNumber: rw.sourceNumber, digest: rw.sourceDigest, itemKey: item.key,
        slot, metric: item.metric, readingId: cited.id, value: cited.value, instrument: cited.instrument,
        at: cited.at, analyst: cited.analyst, valid: cited.valid, status: finding?.status ?? null,
        physicalId: compact + '-' + slot,
        objectLabel: replaced ? '原批实物（更换前罩件）' : '原批同一实物',
      });
    }
    for (const row of item.readings) {
      if (wantSlot || readingMatches(row.rid) || readingMatches(row.objectId)) {
        const object = rw.objects.find(object => object.oid === item.oid);
        const cert = object?.replacement?.certNo ?? null;
        group(item.key, slot, item.metric).rework.push({
          scope: 'rework', rwId: rw.id, itemKey: item.key, slot, metric: item.metric,
          rid: row.rid, value: row.value, instrument: row.instrument, at: row.at, analyst: row.analyst,
          valid: row.valid, physicalId: row.objectId,
          objectLabel: cert ? '返工确认实物（换件凭证 ' + cert + '）' : '返工工位实物', certNo: cert,
        });
      }
    }
  }
  for (const row of source.readings) {
    const key = row.unit + ':' + row.metric;
    if (slotMatches(row.unit) || readingMatches(row.id)) {
      const rwObject = rw.objects.find(object => object.slot === row.unit);
      const replaced = rwObject?.process === 'replaced';
      const finding = sourceFinding.get(key);
      addOriginal(key, row.unit, row.metric, {
        scope: 'original', batch: info.id, releaseLabel: info.id + '-' + rw.sourceNumber,
        decisionNumber: rw.sourceNumber, digest: rw.sourceDigest, itemKey: key,
        slot: row.unit, metric: row.metric, readingId: row.id, value: row.value,
        instrument: row.instrument, at: row.at, analyst: row.analyst, valid: row.valid,
        status: finding?.status ?? null, physicalId: compact + '-' + row.unit,
        objectLabel: replaced ? '原批实物（更换前罩件）' : '原批同一实物',
      });
    }
  }
  return { query: term, rwId: rw.id, groups: [...groups.values()] };
}

export function verifyReworks(file) {
  requireTruth(Array.isArray(file.reworks), 'storage', '返工单列表损坏', 500);
  const correctionIds = new Set();
  for (const correction of file.corrections ?? []) {
    requireTruth(typeof correction.id === 'string' && file.readings.some(row => row.id === correction.readingId),
      'storage', '原批更正引用的读数不存在', 500);
    requireTruth(!correctionIds.has(correction.id), 'storage', '更正编号重复', 500);
    correctionIds.add(correction.id);
  }
  for (const rw of file.reworks) {
    const source = file.decisions[rw.sourceNumber - 1];
    requireTruth(source && source.number === rw.sourceNumber && source.digest === rw.sourceDigest,
      'storage', '返工单引用的原签发不存在或已变动', 500);
    requireTruth(Array.isArray(rw.objects) && Array.isArray(rw.items) && rw.items.length > 0,
      'storage', '返工单实物或项目损坏', 500);
    const rids = new Set();
    for (const item of rw.items) for (const row of item.readings) {
      requireTruth(Number.isInteger(row.rid) && row.rid >= 1 && !rids.has(row.rid),
        'storage', '返工检测编号损坏', 500);
      rids.add(row.rid);
    }
    requireTruth(rw.readingSeq === rids.size, 'storage', '返工检测序号不连续', 500);
    if (rw.release) {
      const decision = rw.release;
      const { digest, ...payload } = decision;
      requireTruth(seal(payload) === digest && decision.kind === 'rework-release' && decision.id === rw.id &&
        decision.sourceDigest === rw.sourceDigest, 'storage', '返工签发校验值不一致', 500);
    }
  }
}
