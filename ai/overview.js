// Database overview: every table with its engine, row format, size and dates, plus routines and events.

import { api } from './api.js';
import { errorBox } from './forms.js';
import { OBJECT_TYPES } from './objects.js';
import { table, rowFilter } from './server.js';
import { h, icon, fmtNumber, fmtBytes, fmtCompact } from './util.js';
import { t, locale } from './i18n.js';

// [label, field, numeric]
const COLUMNS = [
  [t('Nombre'), 'name'],
  [t('Motor'), 'engine'],
  [t('Formato'), 'rowFormat'],
  [t('Filas (aprox.)'), 'rows', true],
  [t('Datos'), 'dataLength', true],
  [t('Índices'), 'indexLength', true],
  [t('Total'), 'size', true],
  [t('Sobrecarga'), 'overhead', true],
  [t('Auto inc.'), 'autoIncrement', true],
  [t('Colación'), 'collation'],
  [t('Actualizada'), 'updated'],
  [t('Comentario'), 'comment'],
];

const bytes = (n) => (n == null ? '' : fmtBytes(n));

// InnoDB reports the free space of its shared tablespace here, which is not per-table overhead.
const overhead = (t) => (t.dataFree && !/innodb/i.test(t.engine || '') ? t.dataFree : null);

export class OverviewTab {
  constructor(app, { db }) {
    this.app = app;
    this.type = 'overview';
    this.icon = 'rows';
    this.db = db;
    this.title = t('Tablas de {db}', { db });
    this.sort = { key: 'name', desc: false };
    this.filterValue = '';
    this.body = h('div', { class: 'structure' });
    this.panel = h('div', { class: 'panel' }, this.body);
    this.load();
  }

  serialize() {
    return { type: 'overview', db: this.db };
  }

  async load() {
    this.body.replaceChildren(h('div', { class: 'empty', html: '<span class="spinner"></span>' }));
    try {
      const data = await api('tables', { db: this.db });
      data.tables.forEach((t) => { t.overhead = overhead(t); });
      this.data = data;
      this.render();
    } catch (error) {
      this.body.replaceChildren(errorBox(error.message, t('No se pudo cargar')));
    }
  }

  setSort(key, numeric) {
    this.sort = this.sort.key === key ? { key, desc: !this.sort.desc } : { key, desc: !!numeric };
    this.render();
  }

  render() {
    const { tables, routines, events } = this.data;
    const baseTables = tables.filter((t) => !t.view);
    const sum = (key) => baseTables.reduce((total, t) => total + (t[key] || 0), 0);
    const maxSize = Math.max(1, ...baseTables.map((t) => t.size || 0));
    const { key, desc } = this.sort;
    const sorted = [...tables].sort((a, b) => {
      const x = a[key];
      const y = b[key];
      const cmp = typeof x === 'number' || typeof y === 'number'
        ? (x ?? -1) - (y ?? -1)
        : String(x ?? '').localeCompare(String(y ?? ''), locale, { numeric: true });
      return desc ? -cmp : cmp;
    });

    const rows = sorted.map((row) => h('tr', {},
      h('td', { class: 'name' }, h('a', { href: '#', class: 'ov-name', html: icon(row.view ? 'view' : 'table'), onclick: (e) => { e.preventDefault(); this.app.openTable(this.db, row.name, 'data'); } }, h('b', {}, row.name))),
      h('td', { class: 'muted' }, row.view ? t('Vista') : row.engine || ''),
      h('td', { class: 'muted' }, row.rowFormat || ''),
      h('td', { class: 'num' }, row.view || row.rows == null ? '' : fmtNumber(row.rows)),
      h('td', { class: 'num' }, bytes(row.dataLength)),
      h('td', { class: 'num' }, bytes(row.indexLength)),
      h('td', { class: 'num' }, row.view ? '' : h('span', { class: 'size-bar' }, h('i', { style: `width:${((row.size || 0) / maxSize) * 100}%` })), h('b', {}, bytes(row.size))),
      h('td', { class: 'num' }, bytes(row.overhead)),
      h('td', { class: 'num' }, row.autoIncrement == null ? '' : fmtNumber(row.autoIncrement)),
      h('td', { class: 'muted' }, row.collation || ''),
      h('td', { class: 'muted' }, row.updated || row.created || ''),
      h('td', { class: 'comment muted', title: row.comment }, row.comment),
      h('td', { class: 'row-actions' },
        h('button', { type: 'button', class: 'icon-btn', title: t('Ver datos'), html: icon('table'), onclick: () => this.app.openTable(this.db, row.name, 'data') }),
        h('button', { type: 'button', class: 'icon-btn', title: t('Estructura'), html: icon('columns'), onclick: () => this.app.openTable(this.db, row.name, 'structure') }))));

    const headers = COLUMNS.map(([label, field, numeric]) => h('span', {
      class: 'sortable' + (field === key ? ' sorted' : ''),
      title: t('Ordenar'),
      onclick: () => this.setSort(field, numeric),
    }, label, field === key ? (desc ? ' ↓' : ' ↑') : ''));

    const filter = rowFilter(rows, t('Filtrar tablas'));
    filter.value = this.filterValue;
    filter.addEventListener('input', () => { this.filterValue = filter.value; });
    if (filter.value) filter.dispatchEvent(new Event('input'));

    const views = tables.length - baseTables.length;
    const totals = [
      t('{n} tablas', { n: fmtNumber(baseTables.length) }),
      views ? t('{n} vistas', { n: fmtNumber(views) }) : '',
      t('~{n} filas', { n: fmtCompact(sum('rows')) }),
      t('datos {size}', { size: fmtBytes(sum('dataLength')) }),
      t('índices {size}', { size: fmtBytes(sum('indexLength')) }),
    ].filter(Boolean).join(' · ');

    this.body.replaceChildren(
      h('div', { class: 'structure-actions' },
        filter,
        h('span', { class: 'flex' }),
        h('span', { class: 'muted' }, totals, ` · ${t('total')} `, h('b', {}, fmtBytes(sum('size')))),
        h('button', { type: 'button', class: 'icon-btn', title: t('Recargar'), html: icon('refresh'), onclick: () => this.load() })),
      table([...headers, ''], rows),
      this.renderObjects(routines, events));
  }

  renderObjects(routines, events) {
    const objects = [
      ...routines.map((r) => ({ type: r.type, name: r.name, detail: r.type === 'FUNCTION' && r.returns ? `RETURNS ${r.returns}` : '', changed: r.altered, comment: r.comment })),
      ...events.map((e) => ({
        type: 'EVENT',
        name: e.name,
        detail: (e.type === 'RECURRING' ? t('Cada {value} {field}', { value: e.intervalValue, field: e.intervalField }) : t('Una vez: {at}', { at: e.executeAt || '' })) + (e.status === 'ENABLED' ? '' : ` · ${t('inactivo')}`),
        changed: e.lastExecuted ? t('ejecutado {date}', { date: e.lastExecuted }) : '',
        comment: '',
      })),
    ];
    const title = h('div', { class: 'struct-head' }, h('h3', {}, t('Procedimientos, funciones y eventos ({n})', { n: objects.length })));
    if (!objects.length) return h('div', {}, title, h('div', { class: 'muted struct-empty' }, t('Esta base de datos no tiene procedimientos, funciones ni eventos.')));
    const rows = objects.map((o) => h('tr', {},
      h('td', { class: 'name' }, h('a', { href: '#', class: 'ov-name', html: icon(OBJECT_TYPES[o.type].icon), onclick: (e) => { e.preventDefault(); this.app.openObject(this.db, o.type, o.name); } }, h('b', {}, o.name))),
      h('td', { class: 'muted' }, OBJECT_TYPES[o.type].label),
      h('td', { class: 'type' }, o.detail),
      h('td', { class: 'muted' }, o.changed || ''),
      h('td', { class: 'comment muted', title: o.comment }, o.comment),
      h('td', { class: 'row-actions' },
        h('button', { type: 'button', class: 'icon-btn', title: t('Abrir'), html: icon('edit'), onclick: () => this.app.openObject(this.db, o.type, o.name) }))));
    return h('div', {}, title, table([t('Nombre'), t('Tipo'), t('Detalle'), t('Modificado'), t('Comentario'), ''], rows));
  }
}
