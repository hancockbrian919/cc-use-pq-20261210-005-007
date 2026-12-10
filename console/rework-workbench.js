import { el, field, select, stages } from './ui.js';

const PROCESS_LABEL = { single: '仅单一表面处理（同一实物）', multi: '多表面或整体处理（同一实物）', replaced: '整件更换（新实物）' };

function verdictText(verdict) {
  return { same_object: '与凭证更换后实物一致，先登结果可保留', old_object: '测得更换前实物，不能支持新件',
    other_object: '实物标识与凭证不一致，须核对', pending: '尚待检测' }[verdict] ?? verdict;
}

function impactPanel(result) {
  return el('div', { class: 'impact', 'data-replace-impact': '', 'data-cert': result.certNo, 'aria-live': 'polite' },
    el('h3', {}, '换件凭证已核对 · ' + result.certNo),
    el('p', { class: 'secondary' }, '实物归属：' + result.confirmed.oldPid + ' → ' + result.confirmed.newPid +
      '（编号 ' + result.confirmed.serial + '）'),
    el('ul', {}, result.affected.map(row => el('li', { 'data-affect-key': row.key, 'data-verdict': row.verdict },
      row.key + '：' + verdictText(row.verdict) + (row.reading ? '（先登 RW #' + row.reading + '）' : '')))),
    el('p', {}, '受影响项目：' + result.affected.map(row => row.key).join('、')),
    el('div', { class: 'line', 'data-continuable': result.continuable.join(',') },
      el('span', {}, '仍可继续：'),
      ...result.continuable.map(key => el('span', { class: 'chip', 'data-continue-key': key }, key))));
}

export function mount({ read, write, report, rwId, refresh }) {
  const root = el('div', { class: 'columns rework-columns', 'data-workbench': '' });
  const checker = el('input', { maxlength: 28, required: true });
  const impactSlot = el('div', { 'data-impact-slot': '' });

  function objectsCard(rw) {
    return el('section', { class: 'card', 'data-objects': rw.objs.length, 'data-objects-checked': rw.eval.oo },
      el('h2', {}, '实物核查与换件凭证（' + rw.eval.oo + '/' + rw.eval.ot + ' 已核查）'),
      field('实物核查人', checker), impactSlot,
      ...rw.objs.map(object => {
        const kids = [
          el('p', {}, el('strong', {}, object.s + ' · ' + object.b + ' 箱'), ' · 实物 ', el('code', {}, object.p),
            object.sn ? ' · 编号 ' + object.sn : ''),
          el('p', { class: 'secondary' }, PROCESS_LABEL[object.proc] ?? object.proc),
        ];
        if (object.ok) kids.push(el('p', { class: 'good', 'data-object-ok': object.o },
          '实物已核查 · ' + object.by + ' · ' + object.at));
        else kids.push(el('button', { type: 'button', 'data-object-check': object.o, onclick: async () => {
          try {
            await write('rework-check', { rw: rw.id, expected: rw.rev, oid: object.o, checker: checker.value });
            await reload();
          } catch (error) { report(error.message, true); }
        } }, '确认实物与工序'));
        if (object.proc === 'replaced') {
          if (object.cn) {
            kids.push(el('p', { class: 'good', 'data-cert': object.cn },
              '换件凭证 ' + object.cn + ' · ' + object.cby + ' · ' + object.cat));
          } else {
            const certNo = el('input', { maxlength: 40, required: true, placeholder: '如 HC-2612-07', 'data-cert-no': '' });
            const certBy = el('input', { maxlength: 28, required: true, placeholder: '送达人', 'data-cert-by': '' });
            kids.push(el('form', { class: 'cert-form', onsubmit: async event => {
              event.preventDefault();
              try {
                const result = await write('rework-replace', { rw: rw.id, expected: rw.rev, oid: object.o,
                  certNo: certNo.value, by: certBy.value });
                impactSlot.replaceChildren(impactPanel(result.result));
              } catch (error) { report(error.message, true); }
            } }, field('换件凭证号', certNo), field('凭证经办人', certBy),
              el('button', { type: 'submit', 'data-cert-submit': object.o }, '登记换件凭证')));
          }
        }
        return el('div', { class: 'object-row', 'data-object-card': object.o }, ...kids);
      }));
  }

  function signCard(rw) {
    const options = [['hold', '隔离'], ...(rw.eval.state === 'eligible' && !rw.rel ? [['release', '放行']] : [])];
    const outcome = select('outcome', options, rw.eval.state === 'eligible' ? 'release' : 'hold');
    const inspector = el('input', { name: 'rw-inspector', maxlength: 28, required: true });
    const note = el('input', { name: 'rw-note', maxlength: 160, required: true });
    const signBtn = el('button', { type: 'submit', 'data-rw-sign': '' }, '签发返工结论');
    return el('form', { class: 'card', 'data-rw-sign-form': '', onsubmit: async event => {
      event.preventDefault();
      signBtn.disabled = true;
      try {
        await write('rework-sign', { rw: rw.id, expected: rw.rev, outcome: outcome.value,
          inspector: inspector.value, note: note.value });
        await refresh();
      } catch (error) { report(error.message, true); signBtn.disabled = false; }
    } }, el('h2', {}, '返工签发'), field('处置结果', outcome), field('返工负责人', inspector),
      field('返工签发说明', note), signBtn,
      rw.rel ? el('p', { class: 'good', 'data-rw-signed': rw.id },
        '本返工已签发 ' + stages[rw.rel.out] + ' · ' + rw.rel.by + ' · ' + rw.rel.at) : null);
  }

  async function reload() {
    const rw = await read('rework', { rw: rwId });
    root.replaceChildren(objectsCard(rw), signCard(rw));
  }
  void reload();
  return root;
}
