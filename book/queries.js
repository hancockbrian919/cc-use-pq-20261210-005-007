import { details, lot, overview } from '../lot/catalog.js';
import { qualify, distribution } from '../qualification/judge.js';
import { instruments, readHistory } from '../qualification/readings.js';
import { integer, Invalid, requireTruth } from '../qualification/values.js';
import { evidence } from './evidence.js';
import { certificate, changes, decisionAt, summaries } from './releases.js';
import { compactRework, findRework, projectRework, reworkSummaries, traceRework } from './rework.js';

function intValue(value, min, max, name) {
  requireTruth(typeof value === 'string' && /^\d{1,6}$/.test(value), 'number', name + '不是有效整数');
  return integer(Number(value), min, max, name);
}

function brief(file) {
  const final = file.decisions.at(-1);
  return { revision: file.revision, outcome: final?.outcome ?? null,
    dirty: !!final && final.evidenceRevision !== file.revision, number: final?.number ?? null };
}

export function read(ledger, path, params) {
  if (path === 'lots') {
    const offset = intValue(params.get('offset') ?? '0', 0, 1000, '起始位置');
    const limit = intValue(params.get('limit') ?? '4', 1, 20, '条数');
    const term = params.get('q') ?? '';
    const line = params.get('line') ?? '';
    requireTruth(term.length <= 60 && ['', '甲线', '乙线', '丙线'].includes(line),
      'filter', '目录查询条件无效');
    return overview(term, line, offset, limit, row => brief(ledger.get(row.id)));
  }
  const id = params.get('id');
  const info = lot(id);
  requireTruth(info, 'batch', '批次不存在', 404);
  const file = ledger.get(id);
  const number = key => intValue(params.get(key), 1, 999999, '签发编号');
  switch (path) {
    case 'details': return { ...details(id), ...brief(file), instruments, now: ledger.now() };
    case 'history': return { revision: file.revision,
      readings: readHistory(info, file, params.get('unit'), params.get('metric')) };
    case 'inspect': return qualify(info, file);
    case 'archive': return { records: summaries(file), corrections: file.corrections ?? [] };
    case 'decision': return decisionAt(file, number('number'));
    case 'evidence': return evidence(decisionAt(file, number('number')), number('reading'), file);
    case 'changes': return changes(decisionAt(file, number('before')), decisionAt(file, number('after')));
    case 'reworks': return { rows: reworkSummaries(file) };
    case 'rework': {
      const rw = findRework(file, params.get('rw') ?? '');
      return compactRework({ ...projectRework(info, file, rw), now: ledger.now() });
    }
    case 'rework-trace': {
      const rw = findRework(file, params.get('rw') ?? '');
      const q = params.get('q') ?? '';
      requireTruth(q.length <= 60, 'filter', '追溯条件过长');
      return traceRework(info, file, rw, q);
    }
    case 'distribution': {
      const metric = params.get('metric');
      requireTruth(['thickness', 'distortion'].includes(metric), 'metric', '只有数值试验可绘制分布');
      return distribution(params.has('number') ? decisionAt(file, number('number')).evaluation :
        qualify(info, file), metric);
    }
    case 'certificate': {
      const row = decisionAt(file, number('number'));
      return { filename: id + '-' + row.number + '.csv', content: certificate(row) };
    }
    default: throw new Invalid('path', '未找到该查询', 404);
  }
}
