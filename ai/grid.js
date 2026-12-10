// Data grid: rendering, selection, sorting, copy and (optionally) inline editing with pending changes.

import { h, esc, icon, menu, copyText, modal, toast } from './util.js';
import { t, locale } from './i18n.js';

const DISPLAY_CHARS = 200;

export class Grid {
  /**
   * @param {HTMLElement} container
   * @param {{editable?: boolean, onChange?: Function, onSort?: Function, onFilter?: Function}} options
   */
  constructor(container, options = {}) {
    this.options = options;
    this.el = h('div', { class: 'grid', tabindex: '0' });
    container.append(this.el);
    this.columns = [];
    this.rows = [];
    this.primaryKey = [];
    this.sort = null;
    this.sel = null;
    this.selectedRows = new Set();
    this.resetChanges();

    this.el.addEventListener('mousedown', (e) => this.onMouseDown(e));
    this.el.addEventListener('dblclick', (e) => this.onDblClick(e));
    this.el.addEventListener('contextmenu', (e) => this.onContextMenu(e));
    this.el.addEventListener('keydown', (e) => this.onKeyDown(e));
  }

  setData({ columns, rows, primaryKey = [], sort = null }) {
    this.columns = columns;
    this.rows = rows;
    this.primaryKey = primaryKey;
    this.sort = sort;
    this.sel = null;
    this.selectedRows.clear();
    this.resetChanges();
    this.render();
  }

  resetChanges() {
    this.edits = new Map();
    this.deleted = new Set();
    this.inserted = [];
  }

  get editable() {
    return !!this.options.editable;
  }

  rowCount() {
    return this.rows.length + this.inserted.length;
  }

  isInserted(r) {
    return r >= this.rows.length;
  }

  value(r, c) {
    if (this.isInserted(r)) return this.inserted[r - this.rows.length][c];
    const edit = this.edits.get(r);
    return edit && c in edit ? edit[c] : this.rows[r][c];
  }

  changeCount() {
    let cells = 0;
    this.edits.forEach((edit, r) => { if (!this.deleted.has(r)) cells += Object.keys(edit).length; });
    return cells + this.deleted.size + this.inserted.length;
  }

  render() {
    const cols = this.columns;
    const sortMark = (name) => (this.sort && this.sort.column === name ? `<span class="sort">${this.sort.dir === 'DESC' ? '▼' : '▲'}</span>` : '');
    let html = '<table><thead><tr><th class="rownum"></th>';
    cols.forEach((col, c) => {
      html += `<th data-c="${c}" title="${esc(col.name)}"><div class="th"><span class="th-name">${col.pk ? icon('pk') : ''}${esc(col.name)} ${sortMark(col.name)}</span><span class="th-type">${esc(col.type || '')}</span></div></th>`;
    });
    html += '</tr></thead><tbody>';
    const total = this.rowCount();
    for (let r = 0; r < total; r++) {
      const inserted = this.isInserted(r);
      const cls = [inserted ? 'row-new' : '', this.deleted.has(r) ? 'row-deleted' : '', this.selectedRows.has(r) ? 'row-sel' : ''].join(' ').trim();
      const edit = inserted ? null : this.edits.get(r);
      html += `<tr data-r="${r}"${cls ? ` class="${cls}"` : ''}><td class="rownum">${inserted ? '+' : r + 1}</td>`;
      for (let c = 0; c < cols.length; c++) {
        const value = this.value(r, c);
        const classes = [];
        if (cols[c].numeric) classes.push('num');
        if (edit && c in edit) classes.push('edited');
        if (this.sel && this.sel.r === r && this.sel.c === c) classes.push('sel');
        html += `<td data-c="${c}"${classes.length ? ` class="${classes.join(' ')}"` : ''}>${this.display(value)}</td>`;
      }
      html += '</tr>';
    }
    html += '</tbody></table>';
    this.el.innerHTML = html;
  }

  display(value) {
    if (value === null) return '<span class="null">NULL</span>';
    if (value === undefined) return '<span class="null">DEFAULT</span>';
    const text = String(value);
    return esc(text.length > DISPLAY_CHARS ? text.slice(0, DISPLAY_CHARS) + '…' : text);
  }

  cellFromEvent(e) {
    const td = e.target.closest('td[data-c]');
    if (!td) return null;
    return { r: Number(td.parentNode.dataset.r), c: Number(td.dataset.c), td };
  }

  select(r, c, scroll = false) {
    this.sel = { r, c };
    this.el.querySelectorAll('td.sel').forEach((td) => td.classList.remove('sel'));
    const td = this.el.querySelector(`tr[data-r="${r}"] td[data-c="${c}"]`);
    if (td) {
      td.classList.add('sel');
      if (scroll) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  onMouseDown(e) {
    if (e.button !== 0 && e.button !== 2) return;
    const th = e.target.closest('th[data-c]');
    if (th && e.button === 0) {
      this.sortBy(this.columns[Number(th.dataset.c)].name);
      return;
    }
    const rownum = e.target.closest('td.rownum');
    if (rownum && e.button === 0) {
      const r = Number(rownum.parentNode.dataset.r);
      if (!(e.metaKey || e.ctrlKey || e.shiftKey)) this.selectedRows.clear();
      if (this.selectedRows.has(r)) this.selectedRows.delete(r); else this.selectedRows.add(r);
      this.el.querySelectorAll('tr.row-sel').forEach((tr) => tr.classList.remove('row-sel'));
      this.selectedRows.forEach((i) => this.el.querySelector(`tr[data-r="${i}"]`)?.classList.add('row-sel'));
      return;
    }
    const cell = this.cellFromEvent(e);
    if (cell) this.select(cell.r, cell.c);
  }

  sortBy(name) {
    const dir = this.sort && this.sort.column === name && this.sort.dir === 'ASC' ? 'DESC' : 'ASC';
    if (this.options.onSort) {
      this.options.onSort(name, dir);
      return;
    }
    if (this.changeCount()) return;
    const c = this.columns.findIndex((col) => col.name === name);
    const numeric = this.columns[c].numeric;
    const factor = dir === 'ASC' ? 1 : -1;
    this.rows.sort((a, b) => {
      if (a[c] === b[c]) return 0;
      if (a[c] === null) return -factor;
      if (b[c] === null) return factor;
      return (numeric ? Number(a[c]) - Number(b[c]) : String(a[c]).localeCompare(String(b[c]), locale, { numeric: true })) * factor;
    });
    this.sort = { column: name, dir };
    this.render();
  }

  onDblClick(e) {
    const cell = this.cellFromEvent(e);
    if (!cell) return;
    if (this.canEdit(cell.r, cell.c)) this.startEdit(cell.r, cell.c);
    else this.viewValue(cell.r, cell.c);
  }

  canEdit(r, c) {
    return this.editable && !this.deleted.has(r) && !this.columns[c].binary;
  }

  viewValue(r, c) {
    const value = this.value(r, c);
    let text = value === null ? 'NULL' : String(value ?? '');
    try {
      if (/^\s*[[{]/.test(text)) text = JSON.stringify(JSON.parse(text), null, 2);
    } catch { /* not JSON */ }
    modal({
      title: this.columns[c].name,
      width: 680,
      body: h('pre', { class: 'code', style: 'max-height:60vh' }, text),
      actions: [{ label: t('Copiar'), onClick: () => copyText(text) }, { label: t('Cerrar'), kind: 'primary' }],
    });
  }

  startEdit(r, c) {
    const td = this.el.querySelector(`tr[data-r="${r}"] td[data-c="${c}"]`);
    if (!td) return;
    this.select(r, c);
    const original = this.value(r, c);
    const editor = h('textarea', { class: 'grid-editor', spellcheck: 'false' });
    editor.value = original == null ? '' : String(original);
    editor.style.left = td.offsetLeft + 'px';
    editor.style.top = td.offsetTop + 'px';
    editor.style.width = Math.max(td.offsetWidth, 160) + 'px';
    editor.style.height = Math.min(220, Math.max(td.offsetHeight, editor.value.includes('\n') || editor.value.length > 60 ? 110 : 0)) + 'px';
    this.el.append(editor);
    editor.focus();
    editor.select();

    let finished = false;
    const finish = (commit, move) => {
      if (finished) return;
      finished = true;
      const text = editor.value;
      editor.remove();
      if (commit && text !== (original == null ? '' : String(original))) this.setValue(r, c, text);
      this.el.focus();
      if (move) this.moveSelection(0, move);
    };
    editor.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') finish(false);
      else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(true); }
      else if (e.key === 'Tab') { e.preventDefault(); finish(true, e.shiftKey ? -1 : 1); }
    });
    editor.addEventListener('blur', () => finish(true));
  }

  setValue(r, c, value) {
    if (this.isInserted(r)) {
      this.inserted[r - this.rows.length][c] = value;
    } else {
      const edit = this.edits.get(r) || {};
      if (value === this.rows[r][c]) delete edit[c]; else edit[c] = value;
      if (Object.keys(edit).length) this.edits.set(r, edit); else this.edits.delete(r);
    }
    this.render();
    this.changed();
  }

  changed() {
    if (this.options.onChange) this.options.onChange(this.changeCount());
  }

  addRow() {
    this.inserted.push(new Array(this.columns.length).fill(undefined));
    this.render();
    this.changed();
    const r = this.rowCount() - 1;
    const c = this.columns.findIndex((col) => !col.binary);
    this.select(r, Math.max(0, c), true);
    this.startEdit(r, Math.max(0, c));
  }

  deleteSelectedRows() {
    const rows = this.selectedRows.size ? [...this.selectedRows] : this.sel ? [this.sel.r] : [];
    if (!rows.length) {
      toast(t('Selecciona una fila (clic en su número) para eliminarla.'), 'info');
      return;
    }
    rows.sort((a, b) => b - a).forEach((r) => {
      if (this.isInserted(r)) this.inserted.splice(r - this.rows.length, 1);
      else if (this.deleted.has(r)) this.deleted.delete(r);
      else this.deleted.add(r);
    });
    this.selectedRows.clear();
    this.sel = null;
    this.render();
    this.changed();
  }

  discard() {
    this.resetChanges();
    this.render();
    this.changed();
  }

  /**
   * Pending edits as {type, where, values} objects understood by the server.
   */
  getChanges() {
    const keyColumns = this.primaryKey.length
      ? this.primaryKey
      : this.columns.filter((col) => !col.binary).map((col) => col.name);
    const where = (r) => {
      const condition = {};
      keyColumns.forEach((name) => { condition[name] = this.rows[r][this.columns.findIndex((col) => col.name === name)]; });
      return condition;
    };
    const changes = [];
    this.edits.forEach((edit, r) => {
      if (this.deleted.has(r)) return;
      const values = {};
      Object.entries(edit).forEach(([c, value]) => { values[this.columns[c].name] = value; });
      changes.push({ type: 'update', where: where(r), values });
    });
    this.deleted.forEach((r) => changes.push({ type: 'delete', where: where(r) }));
    this.inserted.forEach((row) => {
      const values = {};
      row.forEach((value, c) => { if (value !== undefined) values[this.columns[c].name] = value; });
      changes.push({ type: 'insert', values });
    });
    return changes;
  }

  moveSelection(dr, dc) {
    if (!this.sel) { this.select(0, 0, true); return; }
    const r = Math.max(0, Math.min(this.rowCount() - 1, this.sel.r + dr));
    const c = Math.max(0, Math.min(this.columns.length - 1, this.sel.c + dc));
    this.select(r, c, true);
  }

  onKeyDown(e) {
    const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (moves[e.key]) {
      e.preventDefault();
      this.moveSelection(...moves[e.key]);
    } else if (e.key === 'Enter' && this.sel) {
      e.preventDefault();
      if (this.canEdit(this.sel.r, this.sel.c)) this.startEdit(this.sel.r, this.sel.c);
      else this.viewValue(this.sel.r, this.sel.c);
    } else if ((e.metaKey || e.ctrlKey) && e.key === 'c' && this.sel) {
      e.preventDefault();
      const value = this.value(this.sel.r, this.sel.c);
      copyText(value == null ? 'NULL' : String(value));
    } else if (this.editable && (e.key === 'Delete' || e.key === 'Backspace') && this.selectedRows.size) {
      e.preventDefault();
      this.deleteSelectedRows();
    }
  }

  rowObject(r) {
    const obj = {};
    this.columns.forEach((col, c) => { obj[col.name] = this.value(r, c) ?? null; });
    return obj;
  }

  onContextMenu(e) {
    const cell = this.cellFromEvent(e);
    if (!cell) return;
    e.preventDefault();
    const { r, c } = cell;
    this.select(r, c);
    const value = this.value(r, c);
    const column = this.columns[c].name;
    menu(e.clientX, e.clientY, [
      { label: t('Copiar valor'), icon: 'copy', onClick: () => copyText(value == null ? 'NULL' : String(value)) },
      { label: t('Copiar fila como JSON'), icon: 'code', onClick: () => copyText(JSON.stringify(this.rowObject(r), null, 2)) },
      { label: t('Ver valor completo'), icon: 'view', onClick: () => this.viewValue(r, c) },
      this.options.onFilter && !this.isInserted(r) ? { label: t('Filtrar {column} = este valor', { column }), icon: 'filter', onClick: () => this.options.onFilter(column, value) } : null,
      ...(this.canEdit(r, c) ? [
        '-',
        { label: t('Editar celda'), icon: 'wand', onClick: () => this.startEdit(r, c) },
        { label: t('Establecer NULL'), icon: 'x', onClick: () => this.setValue(r, c, null) },
        { label: this.deleted.has(r) ? t('Restaurar fila') : t('Eliminar fila'), icon: 'trash', danger: !this.deleted.has(r), onClick: () => { this.selectedRows = new Set([r]); this.deleteSelectedRows(); } },
      ] : []),
    ]);
  }

  toCSV() {
    const quote = (v) => (v == null ? '' : /[",\n\r;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const lines = [this.columns.map((col) => quote(col.name)).join(',')];
    for (let r = 0; r < this.rows.length; r++) lines.push(this.rows[r].map(quote).join(','));
    return lines.join('\n');
  }
}
