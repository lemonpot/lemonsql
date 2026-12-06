// Database overview: every table with its engine, row format, size and dates, plus routines and events.

import { api } from './api.js';
import { errorBox } from './forms.js';
import { OBJECT_TYPES } from './objects.js';
import { table, rowFilter } from './server.js';
import { h, icon, fmtNumber, fmtBytes, fmtCompact } from './util.js';

// [label, field, numeric]
const COLUMNS = [
  ['Nombre', 'name'],
  ['Motor', 'engine'],
  ['Formato', 'rowFormat'],
  ['Filas (aprox.)', 'rows', true],
  ['Datos', 'dataLength', true],
  ['Índices', 'indexLength', true],
  ['Total', 'size', true],
  ['Sobrecarga', 'overhead', true],
  ['Auto inc.', 'autoIncrement', true],
  ['Colación', 'collation'],
  ['Actualizada', 'updated'],
  ['Comentario', 'comment'],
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
    this.title = `Tablas de ${db}`;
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
      this.body.replaceChildren(errorBox(error.message, 'No se pudo cargar'));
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
        : String(x ?? '').localeCompare(String(y ?? ''), 'es', { numeric: true });
      return desc ? -cmp : cmp;
    });

    const rows = sorted.map((t) => h('tr', {},
      h('td', { class: 'name' }, h('a', { href: '#', class: 'ov-name', html: icon(t.view ? 'view' : 'table'), onclick: (e) => { e.preventDefault(); this.app.openTable(this.db, t.name, 'data'); } }, h('b', {}, t.name))),
      h('td', { class: 'muted' }, t.view ? 'Vista' : t.engine || ''),
      h('td', { class: 'muted' }, t.rowFormat || ''),
      h('td', { class: 'num' }, t.view || t.rows == null ? '' : fmtNumber(t.rows)),
      h('td', { class: 'num' }, bytes(t.dataLength)),
      h('td', { class: 'num' }, bytes(t.indexLength)),
      h('td', { class: 'num' }, t.view ? '' : h('span', { class: 'size-bar' }, h('i', { style: `width:${((t.size || 0) / maxSize) * 100}%` })), h('b', {}, bytes(t.size))),
      h('td', { class: 'num' }, bytes(t.overhead)),
      h('td', { class: 'num' }, t.autoIncrement == null ? '' : fmtNumber(t.autoIncrement)),
      h('td', { class: 'muted' }, t.collation || ''),
      h('td', { class: 'muted' }, t.updated || t.created || ''),
      h('td', { class: 'comment muted', title: t.comment }, t.comment),
      h('td', { class: 'row-actions' },
        h('button', { type: 'button', class: 'icon-btn', title: 'Ver datos', html: icon('table'), onclick: () => this.app.openTable(this.db, t.name, 'data') }),
        h('button', { type: 'button', class: 'icon-btn', title: 'Estructura', html: icon('columns'), onclick: () => this.app.openTable(this.db, t.name, 'structure') }))));

    const headers = COLUMNS.map(([label, field, numeric]) => h('span', {
      class: 'sortable' + (field === key ? ' sorted' : ''),
      title: 'Ordenar',
      onclick: () => this.setSort(field, numeric),
    }, label, field === key ? (desc ? ' ↓' : ' ↑') : ''));

    const filter = rowFilter(rows, 'Filtrar tablas');
    filter.value = this.filterValue;
    filter.addEventListener('input', () => { this.filterValue = filter.value; });
    if (filter.value) filter.dispatchEvent(new Event('input'));

    const views = tables.length - baseTables.length;
    const totals = [
      `${fmtNumber(baseTables.length)} tablas`,
      views ? `${fmtNumber(views)} vistas` : '',
      `~${fmtCompact(sum('rows'))} filas`,
      `datos ${fmtBytes(sum('dataLength'))}`,
      `índices ${fmtBytes(sum('indexLength'))}`,
    ].filter(Boolean).join(' · ');

    this.body.replaceChildren(
      h('div', { class: 'structure-actions' },
        filter,
        h('span', { class: 'flex' }),
        h('span', { class: 'muted' }, totals, ' · total ', h('b', {}, fmtBytes(sum('size')))),
        h('button', { type: 'button', class: 'icon-btn', title: 'Recargar', html: icon('refresh'), onclick: () => this.load() })),
      table([...headers, ''], rows),
      this.renderObjects(routines, events));
  }

  renderObjects(routines, events) {
    const objects = [
      ...routines.map((r) => ({ type: r.type, name: r.name, detail: r.type === 'FUNCTION' && r.returns ? `RETURNS ${r.returns}` : '', changed: r.altered, comment: r.comment })),
      ...events.map((e) => ({
        type: 'EVENT',
        name: e.name,
        detail: (e.type === 'RECURRING' ? `Cada ${e.intervalValue} ${e.intervalField}` : `Una vez: ${e.executeAt || ''}`) + (e.status === 'ENABLED' ? '' : ' · inactivo'),
        changed: e.lastExecuted ? `ejecutado ${e.lastExecuted}` : '',
        comment: '',
      })),
    ];
    const title = h('div', { class: 'struct-head' }, h('h3', {}, `Procedimientos, funciones y eventos (${objects.length})`));
    if (!objects.length) return h('div', {}, title, h('div', { class: 'muted struct-empty' }, 'Esta base de datos no tiene procedimientos, funciones ni eventos.'));
    const rows = objects.map((o) => h('tr', {},
      h('td', { class: 'name' }, h('a', { href: '#', class: 'ov-name', html: icon(OBJECT_TYPES[o.type].icon), onclick: (e) => { e.preventDefault(); this.app.openObject(this.db, o.type, o.name); } }, h('b', {}, o.name))),
      h('td', { class: 'muted' }, OBJECT_TYPES[o.type].label),
      h('td', { class: 'type' }, o.detail),
      h('td', { class: 'muted' }, o.changed || ''),
      h('td', { class: 'comment muted', title: o.comment }, o.comment),
      h('td', { class: 'row-actions' },
        h('button', { type: 'button', class: 'icon-btn', title: 'Abrir', html: icon('edit'), onclick: () => this.app.openObject(this.db, o.type, o.name) }))));
    return h('div', {}, title, table(['Nombre', 'Tipo', 'Detalle', 'Modificado', 'Comentario', ''], rows));
  }
}
