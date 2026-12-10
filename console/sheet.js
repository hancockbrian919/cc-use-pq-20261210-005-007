import { el, field, gridTable, names, readingValue, title, tr } from './ui.js';

const fields = 'unit\tmetric\tinstrument\tat\tvalue\tanalyst\treplaces\treason';

function rows(result) {
  return result.records.map(row => tr({ 'data-sheet-reading': row.id }, [
    row.unit, names[row.metric], readingValue(row.value), row.valid ? '有效设备' : '设备超出有效期',
  ]));
}

export async function render({ id, read, write, live, report }) {
  const info = await read('details');
  const paste = el('textarea', { rows: 9, maxlength: 5500, required: true, spellcheck: 'false' });
  const output = el('section', { class: 'card', 'aria-live': 'polite' }, el('p', {}, '尚未核对清单。'));
  const save = el('button', { type: 'button', disabled: true }, '提交整份清单');
  const verify = el('button', { type: 'submit' }, '核对清单');
  let snapshot;
  let busy = false;
  function reset() {
    snapshot = null;
    save.disabled = true;
    output.replaceChildren(el('p', {}, '清单内容已变化，请重新核对。'));
  }
  paste.addEventListener('input', reset);
  async function preview(event) {
    event.preventDefault();
    if (busy) return;
    const submitted = paste.value;
    busy = true;
    verify.disabled = true;
    save.disabled = true;
    try {
      const result = await write('sheet-preview', { sheet: submitted });
      if (!live() || paste.value !== submitted) return;
      snapshot = { expected: result.revision, sheet: submitted };
      output.replaceChildren(el('h2', {}, '证据修订 ' + result.revision),
        el('p', { 'data-sheet-errors': result.errors.length }, result.records.length + ' 行可登记 · ' +
          result.errors.length + ' 行待处理'),
        result.errors.length ? el('ol', { class: 'warning' }, result.errors.map(row =>
          el('li', {}, '第 ' + row.line + ' 行 · ' + row.message))) : null,
        result.records.length ? gridTable(['样件', '检测', '读数', '设备核对'], rows(result)) : null);
      save.disabled = !!result.errors.length;
    } catch (error) {
      if (live()) report(error.message, true);
    } finally {
      busy = false;
      verify.disabled = false;
    }
  }
  save.addEventListener('click', async () => {
    if (busy || !snapshot) return;
    busy = true;
    save.disabled = true;
    verify.disabled = true;
    paste.disabled = true;
    try {
      const result = await write('import', snapshot);
      if (!live()) return;
      paste.value = '';
      snapshot = null;
      output.replaceChildren(el('p', { 'data-imported': result.result.length }, '已登记 ' + result.result.length +
        ' 行 · 当前证据修订 ' + result.revision));
    } catch (error) {
      if (live()) {
        report(error.message, true);
        if (error.code === 'stale') reset();
        else save.disabled = false;
      }
    } finally {
      busy = false;
      verify.disabled = false;
      paste.disabled = false;
    }
  });
  return [title(id + ' 清单导入', info.title),
    el('div', { class: 'columns' }, el('form', { onsubmit: preview },
      field('制表符分隔的检测清单', paste), el('code', {}, fields.replaceAll('\t', ' · ')),
      el('p', {}, '无复测的行请保留最后两列为空。日期填写 UTC，外观值使用 clear 或 mark。'),
      el('div', { class: 'line' }, verify, save)), output)];
}
