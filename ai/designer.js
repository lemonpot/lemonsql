// Relationship diagram of a database (phpMyAdmin's designer): draggable tables,
// foreign keys as lines, drag a column onto another one to create a foreign key.

import { api } from './api.js';
import { sqlConfirm, errorBox } from './forms.js';
import { h, icon, esc, menu, store } from './util.js';
import { t } from './i18n.js';

const BOX_WIDTH = 230;
const GAP = 40;
const SVG_NS = 'http://www.w3.org/2000/svg';

function svg(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
  return el;
}

export class DesignerTab {
  constructor(app, { db }) {
    this.app = app;
    this.type = 'designer';
    this.icon = 'diagram';
    this.db = db;
    this.title = t('Diagrama {db}', { db });
    this.boxes = {};
    this.panel = h('div', { class: 'panel' });
    this.build();
  }

  serialize() {
    return { type: 'designer', db: this.db };
  }

  get storeKey() { return 'designer.' + this.db; }

  build() {
    const toolbar = h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'icon-btn', title: t('Recargar'), html: icon('refresh'), onclick: () => this.load() }),
      h('button', { type: 'button', class: 'btn btn-ghost', html: `${icon('diagram')}${t('Reorganizar')}`, onclick: () => { store(this.storeKey, {}); this.render(); } }),
      h('span', { class: 'flex' }),
      h('span', { class: 'muted' }, t('Arrastra el punto de una columna a otra para crear una relación · clic en una línea para gestionarla')));
    this.canvas = h('div', { class: 'designer' });
    this.panel.append(toolbar, this.canvas);
  }

  onShow() {
    if (!this.data) this.load();
  }

  async load() {
    this.canvas.replaceChildren(h('div', { class: 'empty', html: '<span class="spinner"></span>' }));
    try {
      this.data = await api('designer', { db: this.db });
      if (Array.isArray(this.data.columns)) this.data.columns = {};
      this.render();
    } catch (error) {
      this.canvas.replaceChildren(errorBox(error.message, t('No se pudo cargar el diagrama')));
    }
  }

  render() {
    const saved = store(this.storeKey) || {};
    this.lines = svg('svg', { class: 'designer-lines' });
    this.canvas.replaceChildren(this.lines);
    this.boxes = {};
    const tables = this.data.tables;
    if (!tables.length) { this.canvas.append(h('div', { class: 'empty' }, t('Esta base de datos no tiene tablas.'))); return; }

    const fkColumns = new Set(this.data.foreignKeys.map((fk) => fk.t + '.' + fk.c));
    for (const table of tables) {
      const columns = this.data.columns[table.name] || [];
      const box = h('div', { class: 'dz-box' + (table.view ? ' view' : '') },
        h('div', { class: 'dz-head', title: t('Doble clic para abrir la estructura'), html: icon(table.view ? 'view' : 'table') + `<span>${esc(table.name)}</span>` }),
        h('div', { class: 'dz-cols' }, columns.map((c) => {
          const key = c.key === 'PRI' ? 'pk' : fkColumns.has(table.name + '.' + c.name) ? 'fk' : '';
          const row = h('div', { class: 'dz-col ' + key, 'data-col': c.name, html: `<span class="dz-key">${key === 'pk' ? 'PK' : key === 'fk' ? 'FK' : ''}</span><span class="dz-name">${esc(c.name)}</span><span class="dz-type">${esc(c.type)}</span>` });
          if (!table.view) row.append(h('span', { class: 'dz-handle', title: t('Arrastra hasta otra columna para crear una clave foránea') }));
          return row;
        })));
      box.dataset.table = table.name;
      this.canvas.append(box);
      this.boxes[table.name] = box;
    }
    this.layout(saved);
    this.drawLines();
    this.bindDrag();
  }

  // Saved positions, or a simple grid for tables without one.
  layout(saved) {
    const names = Object.keys(this.boxes);
    const perRow = Math.max(1, Math.ceil(Math.sqrt(names.length * 1.6)));
    const columnHeights = new Array(perRow).fill(GAP / 2);
    let i = 0;
    for (const name of names) {
      const box = this.boxes[name];
      if (saved[name]) {
        [box.style.left, box.style.top] = [saved[name][0] + 'px', saved[name][1] + 'px'];
        continue;
      }
      const col = i++ % perRow;
      box.style.left = (GAP / 2 + col * (BOX_WIDTH + GAP)) + 'px';
      box.style.top = columnHeights[col] + 'px';
      columnHeights[col] += box.offsetHeight + GAP;
    }
  }

  savePositions() {
    store(this.storeKey, Object.fromEntries(Object.entries(this.boxes).map(([name, box]) => [name, [box.offsetLeft, box.offsetTop]])));
  }

  anchor(table, column, towardsX) {
    const box = this.boxes[table];
    const row = box && box.querySelector(`.dz-col[data-col="${CSS.escape(column)}"]`);
    if (!row) return null;
    const right = towardsX >= box.offsetLeft + box.offsetWidth / 2;
    return { x: box.offsetLeft + (right ? box.offsetWidth : 0), y: box.offsetTop + row.offsetTop + row.offsetHeight / 2, dir: right ? 1 : -1 };
  }

  path(a, b) {
    const bend = Math.max(40, Math.abs(b.x - a.x) / 2);
    return `M${a.x},${a.y} C${a.x + a.dir * bend},${a.y} ${b.x + b.dir * bend},${b.y} ${b.x},${b.y}`;
  }

  drawLines() {
    let width = 0;
    let height = 0;
    Object.values(this.boxes).forEach((box) => {
      width = Math.max(width, box.offsetLeft + box.offsetWidth + GAP);
      height = Math.max(height, box.offsetTop + box.offsetHeight + GAP);
    });
    this.lines.setAttribute('width', width);
    this.lines.setAttribute('height', height);
    this.lines.replaceChildren();
    for (const fk of this.data.foreignKeys) {
      if (fk.rdb !== this.db || !this.boxes[fk.t] || !this.boxes[fk.rt]) continue;
      const target = this.boxes[fk.rt];
      const source = this.boxes[fk.t];
      const a = this.anchor(fk.t, fk.c, target.offsetLeft + target.offsetWidth / 2);
      const b = this.anchor(fk.rt, fk.rc, source.offsetLeft + source.offsetWidth / 2);
      if (!a || !b) continue;
      const d = this.path(a, b);
      const group = svg('g', { class: 'dz-link' });
      const title = svg('title', {});
      title.textContent = `${fk.name}: ${fk.t}.${fk.c} → ${fk.rt}.${fk.rc}`;
      group.append(title, svg('path', { d, class: 'dz-hit' }), svg('path', { d, class: 'dz-line' }), svg('circle', { cx: b.x, cy: b.y, r: 3.5 }));
      group.addEventListener('click', (e) => this.linkMenu(e, fk));
      this.lines.append(group);
    }
  }

  linkMenu(e, fk) {
    menu(e.clientX, e.clientY, [
      { label: t('Abrir {name}', { name: fk.t }), icon: 'columns', onClick: () => this.app.openTable(this.db, fk.t, 'structure') },
      { label: t('Abrir {name}', { name: fk.rt }), icon: 'columns', onClick: () => this.app.openTable(this.db, fk.rt, 'structure') },
      '-',
      { label: t('Eliminar {name}', { name: fk.name }), icon: 'trash', danger: true, onClick: () => sqlConfirm({
        db: this.db, table: fk.t, op: 'dropForeignKey', input: { name: fk.name },
        title: t('Eliminar clave foránea {name}', { name: fk.name }), danger: true, okLabel: t('Eliminar'),
        onDone: () => this.load(),
      }) },
    ]);
  }

  bindDrag() {
    if (this.dragBound) return;
    this.dragBound = true;
    this.canvas.addEventListener('dblclick', (e) => {
      const head = e.target.closest('.dz-head');
      if (head) this.app.openTable(this.db, head.parentElement.dataset.table, 'structure');
    });
    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const handle = e.target.closest('.dz-handle');
      const head = e.target.closest('.dz-head');
      if (handle) this.dragLink(e, handle.parentElement);
      else if (head) this.dragBox(e, head.parentElement);
    });
  }

  dragBox(e, box) {
    e.preventDefault();
    const startX = e.clientX - box.offsetLeft;
    const startY = e.clientY - box.offsetTop;
    let frame = 0;
    box.classList.add('dragging');
    const move = (ev) => {
      box.style.left = Math.max(0, ev.clientX - startX) + 'px';
      box.style.top = Math.max(0, ev.clientY - startY) + 'px';
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => this.drawLines());
    };
    const up = () => {
      box.classList.remove('dragging');
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      this.savePositions();
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }

  dragLink(e, row) {
    e.preventDefault();
    const box = row.closest('.dz-box');
    const rect = this.canvas.getBoundingClientRect();
    const point = (ev) => ({ x: ev.clientX - rect.left + this.canvas.scrollLeft, y: ev.clientY - rect.top + this.canvas.scrollTop });
    const temp = svg('path', { class: 'dz-line dz-temp' });
    this.lines.append(temp);
    const move = (ev) => {
      const p = point(ev);
      const a = this.anchor(box.dataset.table, row.dataset.col, p.x);
      temp.setAttribute('d', this.path(a, { ...p, dir: p.x > a.x ? -1 : 1 }));
    };
    const up = (ev) => {
      temp.remove();
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.dz-col');
      if (!target || target === row) return;
      const table = box.dataset.table;
      const refTable = target.closest('.dz-box').dataset.table;
      sqlConfirm({
        db: this.db, table, op: 'foreignKey',
        input: { columns: [row.dataset.col], refDb: this.db, refTable, refColumns: [target.dataset.col], onDelete: '', onUpdate: '' },
        title: t('Nueva clave foránea {table}.{column} → {refTable}.{refColumn}', { table, column: row.dataset.col, refTable, refColumn: target.dataset.col }),
        okLabel: t('Crear clave foránea'),
        onDone: () => this.load(),
      });
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }
}
