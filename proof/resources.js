export function transfer(records, start, end) {
  const buckets = { script: { response: 0, transfer: 0, files: [] }, api: { response: 0, transfer: 0, files: [] } };
  for (const row of records) {
    if (row.responseEnd <= start || row.responseEnd > end) continue;
    const path = new URL(row.name).pathname;
    const target = path.startsWith('/assets/') ? buckets.script : path.startsWith('/api/') ? buckets.api : null;
    if (!target) continue;
    target.response += row.encodedBodySize;
    target.transfer += row.transferSize;
    target.files.push({ path, start: Math.round(row.startTime), end: Math.round(row.responseEnd),
      response: row.encodedBodySize, transfer: row.transferSize });
  }
  return buckets;
}

export function execution(coverage, origin) {
  return coverage.filter(row => row.url.startsWith(origin + '/assets/')).map(row => ({
    path: new URL(row.url).pathname,
    functions: row.functions.length,
    reached: row.functions.filter(fn => fn.ranges.some(range => range.count > 0)).length,
  })).sort((a, b) => a.path.localeCompare(b.path));
}

export function layout(entries) {
  let peak = 0;
  let first = -Infinity;
  let last = -Infinity;
  let space = 0;
  for (const entry of entries.filter(row => !row.recent).sort((a, b) => a.time - b.time)) {
    if (entry.time - last > 1000 || entry.time - first > 5000) {
      first = entry.time;
      space = 0;
    }
    last = entry.time;
    space += entry.shift;
    peak = Math.max(peak, space);
  }
  return peak;
}

export function compare(split, single) {
  const a = split.phases[0].script.response;
  const b = single.phases[0].script.response;
  return { split: a, single: b, reduction: b - a, percent: Math.round(1000 * (b - a) / b) / 10 };
}
