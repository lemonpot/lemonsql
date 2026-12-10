// Search a whole database (same modes and SQL as phpMyAdmin's database search).

import { api } from './api.js';
import { field, select, input, checkList, sqlConfirm, errorBox } from './forms.js';
import { h, icon, toast, fmtNumber, fmtRows } from './util.js';
import { t } from './i18n.js';

const TYPES = {
  1: t('Al menos una de las palabras'),
  2: t('Todas las palabras'),
  3: t('La frase exacta (parte del valor)'),
  4: t('La frase exacta (valor completo)'),
  5: t('Expresión regular'),
};

const q = (name) => '`' + String(name).replace(/`/g, '``') + '`';

export class SearchTab {
  constructor(app, { db, term = '' }) {
    this.app = app;
    this.type = 'search';
    this.icon = 'search';
    this.db = db;
    this.title = t('Buscar en {db}', { db });
    this.panel = h('div', { class: 'panel' });
    this.build(term);
  }

  serialize() {
    return { type: 'search', db: this.db, term: this.term.value };
  }

  build(term) {
    this.term = input(term, { placeholder: t('Palabras o valor a buscar'), class: 'input search-term' });
    this.term.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.search(); });
    this.term.addEventListener('input', () => this.app.persist());
    this.mode = select(Object.entries(TYPES).map(([value, label]) => ({ value, label })), '1');
    this.column = input('', { placeholder: t('Todas las columnas'), class: 'input mono' });
    this.tablesBox = h('div', { class: 'muted' }, t('Cargando tablas…'));
    const form = h('div', { class: 'search-form struct-form' },
      h('div', { class: 'field-row' }, this.term,
        h('button', { type: 'button', class: 'btn btn-primary', html: `${icon('search')}${t('Buscar')}`, onclick: () => this.search() })),
      h('div', { class: 'field-grid' }, field(t('Buscar'), this.mode), field(t('Solo en la columna'), this.column)),
      h('details', { class: 'advanced' }, h('summary', {}, t('Limitar a algunas tablas')), this.tablesBox));
    this.results = h('div', { class: 'search-results' },
      h('div', { class: 'empty', html: `${icon('search')}<div>${t('Busca un valor en todas las tablas de')} <b></b></div>` }));
    this.results.querySelector('b').textContent = this.db;
    this.panel.append(h('div', { class: 'search-wrap' }, form, this.results));
    this.loadTables();
  }

  onShow() {
    setTimeout(() => this.term.focus(), 0);
  }

  async loadTables() {
    try {
      const data = await api('tables', { db: this.db });
      this.tableList = checkList(data.tables.filter((t) => !t.view).map((t) => t.name));
      this.tablesBox.replaceWith(this.tableList);
    } catch (error) {
      this.tablesBox.textContent = error.message;
    }
  }

  async search() {
    const term = this.term.value;
    if (!term.trim()) { this.term.focus(); return; }
    const tables = this.tableList ? this.tableList.read() : [];
    if (this.tableList && !tables.length) { toast(t('Elige al menos una tabla.'), 'error'); return; }
    this.results.replaceChildren(h('div', { class: 'loading-bar' }));
    try {
      const data = await api('search', { db: this.db, term, type: Number(this.mode.value), tables, column: this.column.value.trim() });
      this.show(term, data);
    } catch (error) {
      this.results.replaceChildren(errorBox(error.message, t('No se pudo buscar')));
    }
  }

  show(term, data) {
    const found = data.results.filter((r) => r.count > 0);
    const header = h('div', { class: 'struct-head' }, h('h3', {},
      data.total ? t('{rows} con «{term}» en {n} {tables}', { rows: fmtRows(data.total), term, n: found.length, tables: found.length === 1 ? t('tabla') : t('tablas') }) : t('Sin coincidencias para «{term}»', { term })));
    if (!found.length) { this.results.replaceChildren(header); return; }
    const from = (table) => `${q(this.db)}.${q(table)}`;
    this.results.replaceChildren(header, h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
      h('thead', {}, h('tr', {}, h('th', {}, t('Tabla')), h('th', {}, t('Coincidencias')), h('th', {}))),
      h('tbody', {}, found.map((r) => h('tr', {},
        h('td', { class: 'name' }, h('b', {}, r.table)),
        h('td', { class: 'num' }, fmtNumber(r.count)),
        h('td', { class: 'row-actions' },
          h('button', { type: 'button', class: 'btn btn-sm', html: `${icon('table')}${t('Ver filas')}`, onclick: () => this.app.openQuery(`SELECT *\nFROM ${from(r.table)}\nWHERE ${r.where}\nLIMIT 500;`, `${r.table}: «${term}»`) }),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost danger-text', html: `${icon('trash')}${t('Eliminar')}`, onclick: () => sqlConfirm({
            db: this.db, statements: [`DELETE FROM ${from(r.table)} WHERE ${r.where}`],
            title: t('Eliminar {rows} de {table}', { rows: fmtRows(r.count), table: r.table }), message: t('Se borrarán todas las filas que coinciden con la búsqueda. No se puede deshacer.'),
            danger: true, okLabel: t('Eliminar filas'),
            onDone: () => { toast(t('Filas eliminadas'), 'success'); this.search(); this.app.refreshTables(); },
          }) }))))))));
  }
}
