import { details, lot, overview } from '../lot/catalog.js';
import { qualify, distribution } from '../qualification/judge.js';
import { instruments, readHistory } from '../qualification/readings.js';
import { integer, Invalid, requireTruth } from '../qualification/values.js';
import { evidence } from './evidence.js';
import { certificate, changes, decisionAt, summaries } from './releases.js';
import { decisionAtRework, reworkBrief, reworkEvidence, reworkStatus } from './reworks.js';

function intValue(value, min, max, name) {
  requireTruth(typeof value === 'string' && /^\d{1,6}$/.test(value), 'number', name + '不是有效整数');
  return integer(Number(value), min, max, name);
}

function brief(file) {
  const final = file.decisions.at(-1);
  return { revision: file.revision, outcome: final?.outcome ?? null,
    dirty: !!final && final.evidenceRevision !== file.revision, number: final?.number ?? null };
}

function reworkRead(ledger, path, params) {
  const id = params.get('id');
  const rework = ledger.getRework(id);
  const info = lot(rework.batch);
  const file = ledger.get(rework.batch);
  const number = key => intValue(params.get(key), 1, 999999, '签发编号');
  switch (path) {
    case 'rework': return reworkStatus(info, rework, file, ledger.now());
    case 'rework-decision': return decisionAtRework(rework, number('number'));
    case 'rework-evidence': {
      const origin = params.get('origin');
      return reworkEvidence(decisionAtRework(rework, number('number')), origin,
        intValue(params.get('reading'), 1, 999999, '读数编号'));
    }
    default: throw new Invalid('path', '未找到该查询', 404);
  }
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
  if (['rework', 'rework-decision', 'rework-evidence'].includes(path)) {
    return reworkRead(ledger, path, params);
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
    case 'archive': return { records: summaries(file) };
    case 'reworks': return { records: ledger.reworksOf(id).map(row => reworkBrief(info, row, file)) };
    case 'decision': return decisionAt(file, number('number'));
    case 'evidence': {
      const found = evidence(decisionAt(file, number('number')), number('reading'));
      const citedBy = ledger.reworksOf(id)
        .filter(rework => rework.units.some(plan => Object.values(plan.carry).includes(found.entry.id)))
        .map(rework => rework.id);
      return { ...found, citedBy };
    }
    case 'changes': return changes(decisionAt(file, number('before')), decisionAt(file, number('after')));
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
