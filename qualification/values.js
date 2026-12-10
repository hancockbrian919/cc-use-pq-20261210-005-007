export class Invalid extends Error {
  constructor(code, message, status = 400, details) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function requireTruth(value, code, message, status, details) {
  if (!value) throw new Invalid(code, message, status, details);
}

export function str(value, max, label) {
  requireTruth(typeof value === 'string' && value.trim() && value.length <= max &&
    !/[\u0000-\u001f\u007f]/u.test(value), 'text', label + '为空、过长或含有控制字符');
  return value.trim().normalize('NFC');
}

export function integer(value, minimum, maximum, label) {
  requireTruth(Number.isSafeInteger(value) && value >= minimum && value <= maximum,
    'number', label + '超出范围');
  return value;
}

export function date(value) {
  const iso = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value);
  const milliseconds = iso ? Date.parse(value) : NaN;
  requireTruth(Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value,
    'time', '请提供精确的 UTC 时间');
  return milliseconds;
}

export function token(value, label) {
  requireTruth(typeof value === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(value),
    'token', label + '格式无效');
  return value;
}

export function hashable(value) {
  if (Array.isArray(value)) return value.map(hashable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, hashable(value[key])]));
  }
  return value;
}
