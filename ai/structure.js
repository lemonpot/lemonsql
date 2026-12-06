// Structure view of a table: columns, indexes, foreign keys, triggers, partitions and table operations.

import { api } from './api.js';
import {
  structureOptions, sqlForm, sqlConfirm, resultModal, field, input, select, opts, checkbox,
  collationOptions, typeOptions, engineOptions, columnList,
} from './forms.js';
import { exportDialog, importDialog } from './transfer.js';
import { h, icon, esc, toast, menu, highlightSql, copyText, fmtNumber, fmtBytes } from './util.js';

const INDEX_CHOICES = { PRIMARY: 'Primaria', UNIQUE: 'Única', INDEX: 'Índice', FULLTEXT: 'Texto completo', SPATIAL: 'Espacial' };
const FK_ACTIONS = ['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION'];
const MAINTENANCE = [['ANALYZE', 'Analizar'], ['CHECK', 'Revisar'], ['CHECKSUM', 'Checksum'], ['OPTIMIZE', 'Optimizar'], ['REPAIR', 'Reparar'], ['FLUSH', 'Vaciar caché (FLUSH)']];
const PARTITION_MAINTENANCE = [['ANALYZE', 'Analizar'], ['CHECK', 'Revisar'], ['OPTIMIZE', 'Optimizar'], ['REBUILD', 'Reconstruir'], ['REPAIR', 'Reparar'], ['TRUNCATE', 'Vaciar']];

/* ---------- Structure view ---------- */

export class StructureView {
  constructor(tab) {
    this.tab = tab;
    this.el = h('div', { class: 'structure hidden' });
    this.selected = new Set();
    this.data = null;
  }

  get db() { return this.tab.db; }
  get table() { return this.tab.table; }

  async load() {
    if (!this.data) this.el.replaceChildren(h('div', { class: 'empty', html: '<span class="spinner"></span>' }));
    try {
      this.data = await api('structure', { db: this.db, table: this.table });
      this.selected.clear();
      this.render();
    } catch (error) {
      this.el.replaceChildren(h('div', { class: 'message-box error' }, h('h4', { html: `${icon('alert')}Error` }), h('div', {}, error.message)));
    }
  }

  // Called after any successful change.
  changed(message = 'Estructura actualizada') {
    toast(message, 'success');
    this.tab.loaded.data = false;
    this.load();
    this.tab.app.refreshTables();
  }

  render() {
    const { data } = this;
    const editable = !data.view;
    const actions = h('div', { class: 'structure-actions' },
      editable ? h('button', { type: 'button', class: 'btn btn-primary', html: `${icon('plus')}Columna`, onclick: () => this.editColumn() }) : null,
      editable ? h('button', { type: 'button', class: 'btn', html: `${icon('key')}Índice`, onclick: () => this.editIndex() }) : null,
      editable ? h('button', { type: 'button', class: 'btn', html: `${icon('link')}Clave foránea`, onclick: () => this.editForeignKey() }) : null,
      editable ? null : h('button', { type: 'button', class: 'btn btn-primary', html: `${icon('edit')}Editar definición`, onclick: () => this.tab.app.openObject(this.db, 'VIEW', this.table) }),
      h('button', { type: 'button', class: 'btn', html: `${icon('tool')}Operaciones`, onclick: (e) => this.operationsMenu(e.currentTarget) }),
      h('button', { type: 'button', class: 'btn btn-ghost', html: `${icon('sparkles')}Preguntar a la IA`, onclick: () => this.tab.app.askAI(`Explícame la tabla \`${this.table}\` de la base \`${this.db}\`: para qué sirve, sus columnas clave, relaciones y un resumen de sus datos.`) }),
      h('span', { class: 'flex' }),
      h('button', { type: 'button', class: 'icon-btn', title: 'Recargar', html: icon('refresh'), onclick: () => this.load() }));

    this.bulkBar = h('div', { class: 'bulk-bar hidden' });
    this.el.replaceChildren(
      actions,
      this.infoCards(),
      h('div', { class: 'struct-head' }, h('h3', {}, `Columnas (${data.columns.length})`), this.bulkBar),
      this.columnsTable(editable));
    if (editable) {
      this.el.append(
        h('div', { class: 'struct-head' }, h('h3', {}, `Índices (${data.indexes.length})`),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('plus')}Agregar índice`, onclick: () => this.editIndex() })),
        this.indexesTable(),
        h('div', { class: 'struct-head' }, h('h3', {}, `Claves foráneas (${data.foreignKeys.length})`),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('plus')}Agregar clave foránea`, onclick: () => this.editForeignKey() })),
        this.foreignKeysTable(),
        h('div', { class: 'struct-head' }, h('h3', {}, `Disparadores (${data.triggers.length})`),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('plus')}Agregar disparador`, onclick: () => this.tab.app.openObject(this.db, 'TRIGGER', null, { table: this.table }) })),
        this.triggersTable(),
        h('div', { class: 'struct-head' }, h('h3', {}, `Particiones (${data.partitions.length})`), this.partitionActions()),
        this.partitionsTable());
    }
    this.el.append(
      h('div', { class: 'struct-head' }, h('h3', {}, data.view ? 'Definición de la vista' : 'DDL'),
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('copy')}Copiar`, onclick: () => copyText(data.create) })),
      h('pre', { class: 'code', html: highlightSql(data.create) }));
  }

  infoCards() {
    const s = this.data.status;
    const cards = this.data.view ? [['Tipo', 'Vista']] : [
      ['Motor', s.engine],
      ['Colación', s.collation],
      ['Filas (aprox.)', fmtNumber(s.rows)],
      ['Datos', fmtBytes(Number(s.dataLength))],
      ['Índices', fmtBytes(Number(s.indexLength))],
      ['Próximo AUTO_INCREMENT', s.autoIncrement ? fmtNumber(s.autoIncrement) : '—'],
      ['Formato de fila', s.rowFormat],
      ['Actualizada', s.updated || s.created || '—'],
    ];
    const el = h('div', { class: 'struct-info' }, cards.map(([label, value]) => h('div', { class: 'info-card' }, h('span', {}, label), h('b', { title: value ?? '' }, value ?? '—'))));
    if (s.comment) el.append(h('div', { class: 'info-card wide' }, h('span', {}, 'Comentario'), h('b', {}, s.comment)));
    return el;
  }

  columnsTable(editable) {
    const keys = this.keyBadges();
    const allBox = h('input', { type: 'checkbox', title: 'Seleccionar todas' });
    const rows = this.data.columns.map((c, i) => {
      const box = h('input', { type: 'checkbox' });
      box.addEventListener('change', () => { box.checked ? this.selected.add(c.name) : this.selected.delete(c.name); this.updateBulkBar(); });
      const tr = h('tr', {},
        editable ? h('td', { class: 'cb' }, box) : null,
        h('td', { class: 'num muted' }, i + 1),
        h('td', { class: 'name', html: `<b>${esc(c.name)}</b>${keys[c.name] || ''}` }),
        h('td', { class: 'mono type' }, c.fullType),
        h('td', { class: 'muted' }, c.collation || ''),
        h('td', {}, c.null ? 'Sí' : 'No'),
        h('td', { class: 'mono', html: defaultLabel(c) }),
        h('td', { class: 'muted' }, c.extra),
        h('td', { class: 'muted comment' }, c.comment),
        editable ? h('td', { class: 'row-actions' },
          h('button', { type: 'button', class: 'icon-btn', title: 'Editar columna', html: icon('edit'), onclick: () => this.editColumn(c) }),
          h('button', { type: 'button', class: 'icon-btn', title: 'Más acciones', html: icon('more'), onclick: (e) => this.columnMenu(e.currentTarget, c) })) : null);
      if (editable) tr.addEventListener('dblclick', (e) => { if (!e.target.closest('input,button')) this.editColumn(c); });
      tr.box = box;
      return tr;
    });
    allBox.addEventListener('change', () => {
      rows.forEach((tr, i) => { tr.box.checked = allBox.checked; allBox.checked ? this.selected.add(this.data.columns[i].name) : this.selected.delete(this.data.columns[i].name); });
      this.updateBulkBar();
    });
    return h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
      h('thead', {}, h('tr', {}, editable ? h('th', { class: 'cb' }, allBox) : null, h('th', {}, '#'), h('th', {}, 'Nombre'), h('th', {}, 'Tipo'), h('th', {}, 'Colación'),
        h('th', {}, 'Nulo'), h('th', {}, 'Predeterminado'), h('th', {}, 'Extra'), h('th', {}, 'Comentario'), editable ? h('th', {}) : null)),
      h('tbody', {}, rows)));
  }

  keyBadges() {
    const badges = {};
    const add = (column, cls, label, title) => { badges[column] = (badges[column] || '') + `<span class="key-badge ${cls}" title="${esc(title)}">${label}</span>`; };
    for (const index of this.data.indexes) {
      const label = { PRIMARY: 'PK', UNIQUE: 'UNI', INDEX: 'IDX', FULLTEXT: 'FT', SPATIAL: 'SP' }[index.choice];
      index.columns.forEach((c) => c.name && add(c.name, index.choice.toLowerCase(), label, `${INDEX_CHOICES[index.choice]}: ${index.name}`));
    }
    for (const fk of this.data.foreignKeys) {
      fk.columns.forEach((c, i) => add(c, 'fk', 'FK', `→ ${fk.refTable}.${fk.refColumns[i]}`));
    }
    return badges;
  }

  updateBulkBar() {
    const count = this.selected.size;
    this.bulkBar.classList.toggle('hidden', !count);
    if (!count) return;
    const columns = [...this.selected].map((name) => ({ name }));
    this.bulkBar.replaceChildren(
      h('span', {}, `${count} ${count === 1 ? 'seleccionada' : 'seleccionadas'}:`),
      ...Object.entries(INDEX_CHOICES).map(([choice, label]) => h('button', { type: 'button', class: 'btn btn-sm', onclick: () => this.quickIndex(choice, columns) }, label)),
      h('button', { type: 'button', class: 'btn btn-sm danger-text', html: `${icon('trash')}Eliminar`, onclick: () => this.dropColumns([...this.selected]) }));
  }

  columnMenu(anchor, column) {
    const rect = anchor.getBoundingClientRect();
    const q = (s) => '`' + s.replace(/`/g, '``') + '`';
    menu(rect.left, rect.bottom + 4, [
      { label: 'Editar columna', icon: 'edit', onClick: () => this.editColumn(column) },
      '-',
      ...Object.entries(INDEX_CHOICES).map(([choice, label]) => ({ label: `Agregar ${label.toLowerCase()}`, icon: 'key', onClick: () => this.quickIndex(choice, [{ name: column.name }]) })),
      '-',
      { label: 'Valores distintos', icon: 'chart', onClick: () => this.tab.app.openQuery(`SELECT ${q(column.name)}, COUNT(*) AS total\nFROM ${q(this.db)}.${q(this.table)}\nGROUP BY ${q(column.name)}\nORDER BY total DESC\nLIMIT 100;`) },
      { label: 'Copiar nombre', icon: 'copy', onClick: () => copyText(column.name) },
      '-',
      { label: 'Eliminar columna', icon: 'trash', danger: true, onClick: () => this.dropColumns([column.name]) },
    ]);
  }

  quickIndex(choice, columns) {
    sqlConfirm({
      db: this.db, table: this.table, op: 'index',
      input: { choice, columns, original: choice === 'PRIMARY' && this.data.indexes.some((i) => i.choice === 'PRIMARY') ? 'PRIMARY' : '' },
      title: `Agregar ${INDEX_CHOICES[choice].toLowerCase()}`,
      message: choice === 'PRIMARY' && this.data.indexes.some((i) => i.choice === 'PRIMARY') ? 'La clave primaria actual se reemplazará.' : '',
      onDone: () => this.changed('Índice creado'),
    });
  }

  dropColumns(names) {
    sqlConfirm({
      db: this.db, table: this.table, op: 'dropColumns', input: { columns: names },
      title: names.length === 1 ? `Eliminar columna ${names[0]}` : `Eliminar ${names.length} columnas`,
      message: 'Los datos de estas columnas se perderán para siempre.',
      danger: true, okLabel: 'Eliminar',
      onDone: () => this.changed('Columna eliminada'),
    });
  }

  async withOptions(fn) {
    try {
      fn(await structureOptions());
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  editColumn(column = null) {
    this.withOptions((options) => {
      const c = column || { null: false, defaultType: 'NONE', type: 'VARCHAR', length: '255' };
      const name = input(c.name, { placeholder: 'nombre_columna' });
      const type = select(typeOptions(options), c.type);
      const length = input(c.length, { placeholder: 'ej. 255, 10,2 o \'a\',\'b\'', class: 'input mono' });
      const defaultTypes = ['NONE', 'USER_DEFINED', 'NULL', 'CURRENT_TIMESTAMP', ...(options.uuid ? ['UUID'] : [])];
      const defaultType = select(opts(defaultTypes, { NONE: 'Ninguno', USER_DEFINED: 'Definido:', UUID: 'UUID()' }), c.defaultType);
      const defaultValue = input(c.defaultType === 'USER_DEFINED' ? c.defaultValue : '', { placeholder: 'valor' });
      const collation = select(collationOptions(options, 'Predeterminada de la tabla'), c.collation);
      const attribute = select(opts(options.attributes), c.attribute);
      const nullable = checkbox('Permite NULL', c.null);
      const autoIncrement = checkbox('AUTO_INCREMENT', c.autoIncrement);
      const index = select(opts(['', ...Object.keys(INDEX_CHOICES)], { '': 'Sin índice', ...INDEX_CHOICES }), '');
      const comment = input(c.comment);
      const virtuality = select(opts(['', ...options.virtualities], { '': 'No (columna normal)' }), c.virtuality);
      const expression = input(c.expression, { class: 'input mono', placeholder: 'ej. CONCAT(nombre, \' \', apellido)' });
      const others = this.data.columns.filter((x) => !column || x.name !== column.name);
      const position = select([
        { value: '', label: column ? 'Mantener posición' : 'Al final' },
        { value: '-first', label: 'Al principio' },
        ...others.map((x) => ({ value: x.name, label: `Después de ${x.name}` })),
      ], '');

      const sync = () => {
        defaultValue.classList.toggle('hidden', defaultType.value !== 'USER_DEFINED');
        expression.closest('.field').classList.toggle('hidden', !virtuality.value);
      };
      const fields = h('div', { class: 'struct-form' },
        h('div', { class: 'field-grid' }, field('Nombre', name), field('Tipo', type)),
        h('div', { class: 'field-grid' },
          field('Longitud / valores', length, { help: 'Para ENUM y SET: \'a\',\'b\',\'c\'' }),
          field('Predeterminado', h('div', { class: 'field-row' }, defaultType, defaultValue))),
        h('div', { class: 'field-grid' }, field('Colación', collation), field('Atributos', attribute)),
        h('div', { class: 'field-row checks' }, nullable.el, autoIncrement.el),
        h('div', { class: 'field-grid' }, field('Comentario', comment), field('Posición', position)),
        h('div', { class: 'field-grid' },
          column ? field('Columna virtual', virtuality) : field('Índice', index),
          column ? h('div') : field('Columna virtual', virtuality)),
        field('Expresión de la columna virtual', expression));
      fields.addEventListener('change', sync);
      sync();

      sqlForm({
        db: this.db, table: this.table,
        title: column ? `Editar columna ${column.name}` : 'Agregar columna',
        op: column ? 'editColumn' : 'addColumn',
        fields,
        collect: () => ({
          original: column?.name, name: name.value, type: type.value, length: length.value,
          defaultType: defaultType.value, defaultValue: defaultValue.value, collation: collation.value,
          attribute: attribute.value, null: nullable.box.checked, autoIncrement: autoIncrement.box.checked,
          index: index.value, comment: comment.value, virtuality: virtuality.value, expression: expression.value,
          position: position.value,
        }),
        okLabel: column ? 'Guardar cambios' : 'Agregar columna',
        width: 720,
        onDone: () => this.changed(column ? 'Columna actualizada' : 'Columna agregada'),
      });
    });
  }

  indexesTable() {
    const { indexes } = this.data;
    if (!indexes.length) return h('div', { class: 'muted struct-empty' }, 'Sin índices. Una clave primaria acelera las búsquedas y permite editar filas de forma segura.');
    return h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Nombre'), h('th', {}, 'Tipo'), h('th', {}, 'Columnas'), h('th', {}, 'Cardinalidad'), h('th', {}, 'Método'), h('th', {}, 'Comentario'), h('th', {}))),
      h('tbody', {}, indexes.map((index) => {
        const last = index.columns[index.columns.length - 1] || {};
        const tr = h('tr', {},
          h('td', { class: 'name' }, h('b', {}, index.name)),
          h('td', { html: `<span class="key-badge ${index.choice.toLowerCase()}">${esc(INDEX_CHOICES[index.choice])}</span>` }),
          h('td', { class: 'mono' }, index.columns.map((c) => (c.name || c.expression) + (c.subPart ? `(${c.subPart})` : '')).join(', ')),
          h('td', { class: 'num' }, last.cardinality == null ? '—' : fmtNumber(last.cardinality)),
          h('td', { class: 'muted' }, index.type || ''),
          h('td', { class: 'muted comment' }, index.comment || ''),
          h('td', { class: 'row-actions' },
            h('button', { type: 'button', class: 'icon-btn', title: 'Editar índice', html: icon('edit'), onclick: () => this.editIndex(index) }),
            h('button', { type: 'button', class: 'icon-btn danger-text', title: 'Eliminar índice', html: icon('trash'), onclick: () => this.dropIndex(index) })));
        tr.addEventListener('dblclick', () => this.editIndex(index));
        return tr;
      }))));
  }

  editIndex(index = null) {
    const names = this.data.columns.map((c) => c.name);
    const choice = select(opts(Object.keys(INDEX_CHOICES), INDEX_CHOICES), index?.choice || 'INDEX');
    const name = input(index && index.choice !== 'PRIMARY' ? index.name : '', { placeholder: 'Automático' });
    const using = select(opts(['', 'BTREE', 'HASH'], { '': 'Predeterminado' }), index?.type && ['BTREE', 'HASH'].includes(index.type) ? index.type : '');
    const comment = input(index?.comment || '');
    const columns = columnList(names, (index?.columns || []).filter((c) => c.name).map((c) => ({ name: c.name, subPart: c.subPart || '' })),
      (row) => ({ subPart: input(row.subPart || '', { class: 'input mono sub-part', placeholder: 'Prefijo', title: 'Longitud del prefijo (opcional, para columnas de texto)' }) }),
      'Agregar columna');
    const sync = () => {
      name.disabled = choice.value === 'PRIMARY';
      using.closest('.field').classList.toggle('hidden', ['FULLTEXT', 'SPATIAL'].includes(choice.value));
    };
    const fields = h('div', { class: 'struct-form' },
      h('div', { class: 'field-grid' }, field('Tipo', choice), field('Nombre', name)),
      field('Columnas (en orden)', columns, { help: 'El orden importa: el índice sirve para búsquedas que usan las primeras columnas.' }),
      h('div', { class: 'field-grid' }, field('Método', using), field('Comentario', comment)));
    fields.addEventListener('change', sync);
    sync();
    sqlForm({
      db: this.db, table: this.table,
      title: index ? `Editar índice ${index.name}` : 'Agregar índice',
      op: 'index',
      fields,
      collect: () => ({ choice: choice.value, name: name.value, using: using.value, comment: comment.value, columns: columns.read(), original: index?.name || '' }),
      okLabel: index ? 'Guardar índice' : 'Crear índice',
      onDone: () => this.changed(index ? 'Índice actualizado' : 'Índice creado'),
    });
  }

  dropIndex(index) {
    sqlConfirm({
      db: this.db, table: this.table, op: 'dropIndex', input: { name: index.name },
      title: `Eliminar índice ${index.name}`,
      message: index.choice === 'PRIMARY' ? 'Sin clave primaria, las ediciones de filas identificarán cada fila por todas sus columnas.' : '',
      danger: true, okLabel: 'Eliminar',
      onDone: () => this.changed('Índice eliminado'),
    });
  }

  foreignKeysTable() {
    const keys = this.data.foreignKeys;
    if (!keys.length) {
      const innodb = /innodb/i.test(this.data.status.engine || '');
      return h('div', { class: 'muted struct-empty' }, innodb ? 'Sin claves foráneas.' : `El motor ${this.data.status.engine || ''} no aplica claves foráneas; usa InnoDB (Operaciones → Opciones de tabla).`);
    }
    return h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Nombre'), h('th', {}, 'Columnas'), h('th', {}, 'Referencia'), h('th', {}, 'ON DELETE'), h('th', {}, 'ON UPDATE'), h('th', {}))),
      h('tbody', {}, keys.map((fk) => h('tr', {},
        h('td', { class: 'name' }, h('b', {}, fk.name)),
        h('td', { class: 'mono' }, fk.columns.join(', ')),
        h('td', { class: 'mono' }, `${fk.refDb === this.db ? '' : fk.refDb + '.'}${fk.refTable} (${fk.refColumns.join(', ')})`),
        h('td', {}, fk.onDelete),
        h('td', {}, fk.onUpdate),
        h('td', { class: 'row-actions' },
          h('button', { type: 'button', class: 'icon-btn', title: 'Editar', html: icon('edit'), onclick: () => this.editForeignKey(fk) }),
          h('button', { type: 'button', class: 'icon-btn danger-text', title: 'Eliminar', html: icon('trash'), onclick: () => this.dropForeignKey(fk) }),
          h('button', { type: 'button', class: 'icon-btn', title: 'Abrir tabla referenciada', html: icon('external'), onclick: () => this.tab.app.openTable(fk.refDb, fk.refTable, 'structure') })))))));
  }

  editForeignKey(fk = null) {
    const app = this.tab.app;
    const name = input(fk?.name || '', { placeholder: 'Automático' });
    const refDb = select(opts(app.state.databases), fk?.refDb || this.db);
    const refTable = select([], '');
    const onDelete = select(opts(['', ...FK_ACTIONS], { '': 'Predeterminado (RESTRICT)' }), fk?.onDelete || '');
    const onUpdate = select(opts(['', ...FK_ACTIONS], { '': 'Predeterminado (RESTRICT)' }), fk?.onUpdate || '');
    let refColumnsByTable = {};
    const refSelect = (value) => select(opts(['', ...(refColumnsByTable[refTable.value] || []).map((c) => c.name)], { '': 'Columna referenciada…' }), value || '');
    const pairs = (fk?.columns || []).map((c, i) => ({ name: c, ref: fk.refColumns[i] }));
    const columns = columnList(this.data.columns.map((c) => c.name), pairs, (row) => ({ arrow: h('span', { class: 'muted', html: '→' }), ref: refSelect(row.ref) }), 'Agregar columna');
    columns.read = () => [...columns.list.children].map((r) => ({ name: r.read().name, ref: r.controls.ref.value })).filter((r) => r.name);

    const refreshRefColumns = () => {
      for (const row of columns.list.children) {
        const old = row.controls.ref;
        const next = refSelect(old.value);
        old.replaceWith(next);
        row.controls.ref = next;
      }
    };
    const loadTables = async (keep) => {
      try {
        const data = await api('tables', { db: refDb.value });
        refColumnsByTable = Array.isArray(data.columns) ? {} : data.columns;
        const tables = data.tables.filter((t) => !t.view).map((t) => t.name);
        refTable.replaceChildren(...opts(['', ...tables], { '': 'Elige tabla…' }).map((o) => h('option', { value: o.value }, o.label)));
        refTable.value = tables.includes(keep) ? keep : '';
        refTable.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (error) {
        toast(error.message, 'error');
      }
    };
    refDb.addEventListener('change', () => loadTables(''));
    refTable.addEventListener('change', refreshRefColumns);
    loadTables(fk?.refTable || '');

    const fields = h('div', { class: 'struct-form' },
      h('div', { class: 'field-grid' }, field('Nombre de la restricción', name), h('div')),
      h('div', { class: 'field-grid' }, field('Base de datos referenciada', refDb), field('Tabla referenciada', refTable)),
      field('Columnas → columnas referenciadas', columns, { help: 'Las columnas deben tener el mismo tipo y la referenciada debe estar indexada.' }),
      h('div', { class: 'field-grid' }, field('ON DELETE', onDelete), field('ON UPDATE', onUpdate)));
    sqlForm({
      db: this.db, table: this.table,
      title: fk ? `Editar clave foránea ${fk.name}` : 'Agregar clave foránea',
      op: 'foreignKey',
      fields,
      collect: () => {
        const list = columns.read();
        return { name: name.value, refDb: refDb.value, refTable: refTable.value, columns: list.map((r) => r.name), refColumns: list.map((r) => r.ref), onDelete: onDelete.value, onUpdate: onUpdate.value, original: fk?.name || '' };
      },
      okLabel: fk ? 'Guardar' : 'Crear clave foránea',
      width: 720,
      onDone: () => this.changed(fk ? 'Clave foránea actualizada' : 'Clave foránea creada'),
    });
  }

  dropForeignKey(fk) {
    sqlConfirm({
      db: this.db, table: this.table, op: 'dropForeignKey', input: { name: fk.name },
      title: `Eliminar clave foránea ${fk.name}`, danger: true, okLabel: 'Eliminar',
      onDone: () => this.changed('Clave foránea eliminada'),
    });
  }

  triggersTable() {
    const { triggers } = this.data;
    if (!triggers.length) return h('div', { class: 'muted struct-empty' }, 'Sin disparadores. Ejecutan SQL automáticamente antes o después de un INSERT, UPDATE o DELETE.');
    const open = (t) => this.tab.app.openObject(this.db, 'TRIGGER', t.name);
    return h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Nombre'), h('th', {}, 'Momento'), h('th', {}, 'Evento'), h('th', {}, 'Sentencia'), h('th', {}, 'Definidor'), h('th', {}))),
      h('tbody', {}, triggers.map((t) => {
        const tr = h('tr', {},
          h('td', { class: 'name' }, h('b', {}, t.name)),
          h('td', {}, t.timing),
          h('td', {}, t.event),
          h('td', { class: 'mono comment', title: t.statement }, t.statement.replace(/\s+/g, ' ')),
          h('td', { class: 'muted' }, t.definer),
          h('td', { class: 'row-actions' },
            h('button', { type: 'button', class: 'icon-btn', title: 'Editar disparador', html: icon('edit'), onclick: () => open(t) }),
            h('button', { type: 'button', class: 'icon-btn danger-text', title: 'Eliminar disparador', html: icon('trash'), onclick: () => this.dropTrigger(t) })));
        tr.addEventListener('dblclick', () => open(t));
        return tr;
      }))));
  }

  dropTrigger(trigger) {
    sqlConfirm({
      db: this.db, op: 'dropObject', input: { type: 'TRIGGER', name: trigger.name },
      title: `Eliminar disparador ${trigger.name}`, danger: true, okLabel: 'Eliminar',
      onDone: () => this.changed('Disparador eliminado'),
    });
  }

  partitionActions() {
    const partitioned = this.data.partitions.length > 0;
    const table = '`' + this.table.replace(/`/g, '``') + '`';
    const template = `-- Ajusta la columna y los rangos. La columna debe formar parte de cada clave primaria/única.\nALTER TABLE ${table}\nPARTITION BY RANGE (YEAR(fecha)) (\n  PARTITION p2024 VALUES LESS THAN (2025),\n  PARTITION p2025 VALUES LESS THAN (2026),\n  PARTITION pmax VALUES LESS THAN MAXVALUE\n);`;
    return h('div', { class: 'field-row' },
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('code')}${partitioned ? 'Reparticionar…' : 'Particionar…'}`, onclick: () => this.tab.app.openQuery(template, `Particionar ${this.table}`) }),
      partitioned ? h('button', { type: 'button', class: 'btn btn-sm btn-ghost danger-text', html: `${icon('x')}Quitar particionado`, onclick: () => sqlConfirm({
        db: this.db, table: this.table, op: 'removePartitioning',
        title: `Quitar particionado de ${this.table}`, message: 'Los datos se conservan; la tabla deja de estar dividida en particiones.',
        onDone: () => this.changed('Particionado eliminado'),
      }) }) : null);
  }

  partitionsTable() {
    const { partitions } = this.data;
    if (!partitions.length) return h('div', { class: 'muted struct-empty' }, 'La tabla no está particionada.');
    const selected = new Set();
    const bar = h('div', { class: 'bulk-bar hidden' });
    const updateBar = () => {
      bar.classList.toggle('hidden', !selected.size);
      const list = [...selected];
      bar.replaceChildren(h('span', {}, `${list.length} ${list.length === 1 ? 'seleccionada' : 'seleccionadas'}:`),
        ...PARTITION_MAINTENANCE.map(([kind, label]) => h('button', { type: 'button', class: 'btn btn-sm', onclick: () => this.partitionMaintenance(kind, label, list) }, label)),
        h('button', { type: 'button', class: 'btn btn-sm danger-text', html: `${icon('trash')}Eliminar`, onclick: () => this.partitionMaintenance('DROP', 'Eliminar particiones', list) }));
    };
    const first = partitions[0];
    return h('div', {},
      h('div', { class: 'muted', style: 'margin:0 0 8px' }, `Método: ${first.method}${first.expression ? ` (${first.expression})` : ''}`),
      bar,
      h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
        h('thead', {}, h('tr', {}, h('th', { class: 'cb' }), h('th', {}, 'Partición'), h('th', {}, 'Subpartición'), h('th', {}, 'Valores'), h('th', {}, 'Filas'), h('th', {}, 'Datos'), h('th', {}, 'Índices'), h('th', {}, 'Comentario'))),
        h('tbody', {}, partitions.map((p, i) => {
          const box = h('input', { type: 'checkbox' });
          box.addEventListener('change', () => { box.checked ? selected.add(p.name) : selected.delete(p.name); updateBar(); });
          const firstSubpartition = partitions.findIndex((x) => x.name === p.name) === i;
          return h('tr', {},
            h('td', { class: 'cb' }, firstSubpartition ? box : null),
            h('td', { class: 'name' }, h('b', {}, p.name)),
            h('td', { class: 'muted' }, p.subpartition || ''),
            h('td', { class: 'mono' }, p.description || ''),
            h('td', { class: 'num' }, fmtNumber(p.rows)),
            h('td', { class: 'num' }, fmtBytes(Number(p.dataLength))),
            h('td', { class: 'num' }, fmtBytes(Number(p.indexLength))),
            h('td', { class: 'muted comment' }, p.comment || ''));
        })))));
  }

  partitionMaintenance(kind, label, partitions) {
    sqlConfirm({
      db: this.db, table: this.table, op: 'partitionMaintenance', input: { kind, partitions },
      title: label, okLabel: label,
      danger: kind === 'DROP' || kind === 'TRUNCATE',
      message: kind === 'DROP' ? 'Las particiones y sus filas se eliminarán para siempre.' : kind === 'TRUNCATE' ? 'Se borrarán todas las filas de estas particiones.' : '',
      onDone: (results) => this.maintenanceDone(label, results),
    });
  }

  operationsMenu(anchor) {
    const rect = anchor.getBoundingClientRect();
    const view = this.data.view;
    menu(rect.left, rect.bottom + 4, [
      view ? null : { label: 'Opciones de tabla…', icon: 'settings', meta: 'motor, colación, comentario', onClick: () => this.tableOptions() },
      { label: 'Renombrar o mover…', icon: 'edit', onClick: () => this.renameTable() },
      view ? null : { label: 'Copiar tabla…', icon: 'copy', onClick: () => this.copyTable() },
      '-',
      { label: 'Exportar…', icon: 'download', onClick: () => exportDialog(this.tab.app, { db: this.db, table: this.table }) },
      view ? null : { label: 'Importar…', icon: 'upload', onClick: () => importDialog(this.tab.app, { db: this.db, table: this.table }) },
      view ? null : '-',
      ...(view ? [] : MAINTENANCE.map(([kind, label]) => ({ label, icon: 'tool', onClick: () => this.maintenance(kind, label) }))),
      '-',
      view ? null : { label: 'Vaciar tabla (TRUNCATE)', icon: 'trash', danger: true, onClick: () => this.truncate() },
      { label: view ? 'Eliminar vista' : 'Eliminar tabla', icon: 'trash', danger: true, onClick: () => this.dropTable() },
      '-',
      { label: 'Abrir operaciones en phpMyAdmin clásico', icon: 'external', onClick: () => window.open(this.tab.classicUrl('/table/operations'), '_blank') },
    ]);
  }

  tableOptions() {
    this.withOptions((options) => {
      const s = this.data.status;
      const comment = input(s.comment);
      const engine = select(engineOptions(options, s.engine || ''), s.engine || '');
      const collation = select(collationOptions(options, s.collation || ''), s.collation || '');
      const convert = checkbox('Convertir también todas las columnas de texto a esta colación');
      const autoIncrement = input(s.autoIncrement ?? '', { class: 'input mono' });
      const fields = h('div', { class: 'struct-form' },
        field('Comentario de la tabla', comment),
        h('div', { class: 'field-grid' }, field('Motor de almacenamiento', engine), field('Próximo AUTO_INCREMENT', autoIncrement)),
        field('Colación predeterminada', collation),
        h('div', { class: 'field-row checks' }, convert.el));
      sqlForm({
        db: this.db, table: this.table, title: 'Opciones de tabla', op: 'tableOptions', fields,
        collect: () => ({ comment: comment.value, engine: engine.value, collation: collation.value, convert: convert.box.checked, autoIncrement: autoIncrement.value }),
        okLabel: 'Aplicar',
        onDone: () => this.changed('Opciones actualizadas'),
      });
    });
  }

  targetFields(nameValue) {
    const targetDb = select(opts(this.tab.app.state.databases), this.db);
    const name = input(nameValue);
    return { targetDb, name, el: h('div', { class: 'field-grid' }, field('Base de datos', targetDb), field('Nombre', name)) };
  }

  renameTable() {
    const target = this.targetFields(this.table);
    sqlForm({
      db: this.db, table: this.table, title: `Renombrar o mover ${this.table}`, op: 'renameTable',
      fields: h('div', { class: 'struct-form' }, target.el),
      collect: () => ({ targetDb: target.targetDb.value, name: target.name.value }),
      okLabel: 'Renombrar',
      onDone: () => {
        toast('Tabla renombrada', 'success');
        this.tab.app.closeTab(this.tab, true);
        this.tab.app.refreshTables();
        this.tab.app.openTable(target.targetDb.value, target.name.value.trim(), 'structure');
      },
    });
  }

  copyTable() {
    const target = this.targetFields(this.table + '_copia');
    const withData = checkbox('Copiar también los datos', true);
    sqlForm({
      db: this.db, table: this.table, title: `Copiar ${this.table}`, op: 'copyTable',
      fields: h('div', { class: 'struct-form' }, target.el, h('div', { class: 'field-row checks' }, withData.el),
        h('div', { class: 'help' }, 'Copia columnas e índices. Las claves foráneas y los disparadores no se copian.')),
      collect: () => ({ targetDb: target.targetDb.value, name: target.name.value, withData: withData.box.checked }),
      okLabel: 'Copiar',
      onDone: () => {
        toast('Tabla copiada', 'success');
        this.tab.app.refreshTables();
        this.tab.app.openTable(target.targetDb.value, target.name.value.trim(), 'structure');
      },
    });
  }

  maintenance(kind, label) {
    sqlConfirm({
      db: this.db, table: this.table, op: 'maintenance', input: { kind },
      title: label, okLabel: label,
      onDone: (results) => this.maintenanceDone(label, results),
    });
  }

  maintenanceDone(label, results) {
    const result = results.find((r) => r.columns);
    if (!result) { this.changed(`${label}: listo`); return; }
    resultModal(label, result);
    this.load();
  }

  truncate() {
    sqlConfirm({
      db: this.db, table: this.table, op: 'truncate',
      title: `Vaciar ${this.table}`,
      message: `Se borrarán TODAS las filas de ${this.table} (~${fmtNumber(this.data.status.rows)}). No se puede deshacer.`,
      danger: true, okLabel: 'Vaciar tabla',
      onDone: () => this.changed('Tabla vaciada'),
    });
  }

  dropTable() {
    const view = this.data.view;
    sqlConfirm({
      db: this.db, table: this.table, op: 'dropTable', input: { view },
      title: `Eliminar ${view ? 'vista' : 'tabla'} ${this.table}`,
      message: view ? 'La vista se eliminará (los datos de las tablas no se tocan).' : `La tabla ${this.table} y todos sus datos se eliminarán para siempre.`,
      danger: true, okLabel: 'Eliminar',
      onDone: () => {
        toast(view ? 'Vista eliminada' : 'Tabla eliminada', 'success');
        this.tab.app.closeTab(this.tab, true);
        this.tab.app.refreshTables();
      },
    });
  }
}

function defaultLabel(c) {
  if (c.defaultType === 'NONE') return '<span class="muted">—</span>';
  if (c.defaultType === 'NULL') return '<span class="null">NULL</span>';
  if (c.defaultType === 'USER_DEFINED') return esc(c.defaultValue);
  return esc(c.defaultType === 'UUID' ? 'UUID()' : c.defaultType);
}

// "New table" dialog used from the sidebar.
export function createTable(app, db) {
  structureOptions().then((options) => {
    const name = input('', { placeholder: 'nombre_tabla' });
    const engine = select(engineOptions(options, 'Predeterminado del servidor'), '');
    const collation = select(collationOptions(options, 'Predeterminada de la base de datos'), '');
    const comment = input('');
    sqlForm({
      db, title: `Nueva tabla en ${db}`, op: 'createTable',
      fields: h('div', { class: 'struct-form' },
        field('Nombre', name),
        h('div', { class: 'field-grid' }, field('Motor', engine), field('Colación', collation)),
        field('Comentario', comment),
        h('div', { class: 'help' }, 'Se crea con una clave primaria id AUTO_INCREMENT; después agrega columnas e índices en Estructura.')),
      collect: () => ({ name: name.value, engine: engine.value, collation: collation.value, comment: comment.value }),
      okLabel: 'Crear tabla',
      onDone: async () => {
        toast('Tabla creada', 'success');
        await app.refreshTables();
        app.openTable(db, name.value.trim(), 'structure');
      },
    });
  }).catch((error) => toast(error.message, 'error'));
}
