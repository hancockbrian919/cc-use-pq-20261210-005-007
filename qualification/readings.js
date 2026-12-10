import { checks, profiles, sampleBox } from '../lot/catalog.js';
import { date, integer, requireTruth, str } from './values.js';

export const instruments = Object.freeze({
  gauge: { name: '桌面测厚仪', metric: 'thickness', from: '2026-11-20', until: '2026-12-20' },
  expired: { name: '备用测厚仪', metric: 'thickness', from: '2026-11-02', until: '2026-11-28' },
  flat: { name: '平面检测台', metric: 'distortion', from: '2026-11-22', until: '2026-12-20' },
  lens: { name: '目视检验台', metric: 'visual', from: '2026-11-10', until: '2026-12-20' },
});

function unitSpec(info, raw, recordedAt) {
  requireTruth(profiles[info.profile].units.includes(raw.unit), 'unit', '样件必须属于当前批次');
  requireTruth(Object.hasOwn(checks, raw.metric), 'metric', '不存在该试验指标');
  requireTruth(Object.hasOwn(instruments, raw.instrument) && instruments[raw.instrument].metric === raw.metric,
    'instrument', '设备不适用于该指标');
  const at = date(raw.at);
  requireTruth(at >= Date.parse(info.date) && at <= date(recordedAt), 'time', '检测应发生在批次开始后、入账前');
  const apparatus = instruments[raw.instrument];
  const day = raw.at.slice(0, 10);
  return { unit: raw.unit, box: sampleBox(raw.unit), metric: raw.metric, instrument: raw.instrument,
    at: raw.at, recordedAt, valid: day >= apparatus.from && day <= apparatus.until };
}

function valueFor(metric, value) {
  if (metric === 'visual') {
    requireTruth(['clear', 'mark'].includes(value), 'value', '外观只能登记无瑕疵或有瑕疵');
    return value;
  }
  return integer(value, 0, 3000, '测量读数');
}

export function retestBasis(previous, details, raw) {
  requireTruth(raw.replaces === previous.id, 'retest', '请明确选择当前读数作为复测依据', 409);
  requireTruth(!previous.valid && details.valid && previous.at < details.at,
    'retest', '仅可用检测时间更晚的有效设备复测失准读数', 422);
  return { replaces: previous.id, reason: str(raw.reason, 120, '复测依据') };
}

export function captureAs(info, file, raw, recordedAt, succeed) {
  const details = unitSpec(info, raw, recordedAt);
  const previous = currentReadings(file).get(raw.unit + ':' + raw.metric);
  let replaces = null;
  let reason = null;
  if (previous) ({ replaces, reason } = succeed(previous, details, raw));
  else requireTruth(raw.replaces == null, 'retest', '原读数不属于此样件与指标', 409);
  const row = { id: file.readings.length + 1, ...details, value: valueFor(raw.metric, raw.value),
    analyst: str(raw.analyst, 28, '检验员'), replaces, reason };
  file.readings.push(row);
  return row;
}

export function capture(info, file, raw, recordedAt) {
  return captureAs(info, file, raw, recordedAt, retestBasis);
}

export function correct(info, file, raw, recordedAt) {
  const row = captureAs(info, file, raw, recordedAt, (previous, details, input) => {
    requireTruth(previous.valid, 'correct', '失准读数请登记复测而非更正', 409);
    requireTruth(input.replaces === previous.id, 'correct', '更正须指明当前读数', 409);
    requireTruth(details.valid && previous.at < details.at, 'correct',
      '更正须使用有效设备且检测时间更晚', 422);
    return { replaces: previous.id, reason: str(input.reason, 120, '更正说明') };
  });
  row.correction = true;
  return row;
}

export function currentReadings(file) {
  const current = new Map();
  for (const row of file.readings) {
    const key = row.unit + ':' + row.metric;
    current.set(key, row);
  }
  return current;
}

export function readHistory(info, file, unit, metric) {
  requireTruth(!unit || profiles[info.profile].units.includes(unit), 'unit', '不存在该样件', 404);
  requireTruth(!metric || Object.hasOwn(checks, metric), 'metric', '不存在该指标', 404);
  return file.readings.filter(row => (!unit || row.unit === unit) && (!metric || row.metric === metric));
}
