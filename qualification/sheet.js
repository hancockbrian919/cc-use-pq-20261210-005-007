import { capture } from './readings.js';
import { Invalid, integer, requireTruth } from './values.js';

const columns = ['unit', 'metric', 'instrument', 'at', 'value', 'analyst', 'replaces', 'reason'];

function row(line, index) {
  const values = line.split('\t');
  requireTruth(values.length === columns.length, 'sheet-columns', '每条检测应有八个制表符字段', 422,
    { line: index + 2 });
  const raw = Object.fromEntries(columns.map((key, i) => [key, values[i].trim()]));
  if (raw.metric !== 'visual') {
    requireTruth(/^\d+$/.test(raw.value), 'sheet-value', '数字读数应为整数', 422, { line: index + 2 });
    raw.value = Number(raw.value);
  }
  if (raw.replaces) {
    requireTruth(/^\d+$/.test(raw.replaces), 'sheet-reference', '原读数编号应为整数', 422, { line: index + 2 });
    raw.replaces = Number(raw.replaces);
  } else raw.replaces = null;
  return raw;
}

export function parseSheet(content) {
  requireTruth(typeof content === 'string' && content.length <= 5500, 'sheet', '检测清单过长或格式无效', 422);
  const lines = content.replace(/^\uFEFF/u, '').replace(/(?:\r?\n)+$/u, '').split(/\r?\n/u);
  requireTruth(lines[0] === columns.join('\t'), 'sheet-header', '检测清单的字段顺序不正确', 422);
  integer(lines.length - 1, 1, 20, '检测清单行数');
  return lines.slice(1).map(row);
}

export function previewSheet(info, file, input, at) {
  const copy = { readings: [...file.readings] };
  const records = [];
  const errors = [];
  for (const [index, raw] of parseSheet(input.sheet).entries()) {
    try {
      const record = capture(info, copy, raw, at);
      records.push(record);
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
      errors.push({ line: index + 2, code: error.code, message: error.message });
    }
  }
  return { revision: file.revision, records, errors };
}

export function applySheet(info, file, raw, at) {
  requireTruth(raw.expected === file.revision, 'stale', '批次读数有变化，请重新核对整份清单', 409,
    { revision: file.revision });
  const preview = previewSheet(info, file, raw, at);
  requireTruth(!preview.errors.length, 'sheet-validation', '清单存在问题，未登记任何一行', 422, preview.errors);
  file.readings.push(...preview.records);
  return preview.records;
}
