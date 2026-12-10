// Structure view of a table: columns, indexes, foreign keys, triggers, partitions and table operations.

import { api } from './api.js';
import {
  structureOptions, sqlForm, sqlConfirm, resultModal, field, input, select, opts, checkbox,
  collationOptions, typeOptions, engineOptions, columnList,
} from './forms.js';
import { exportDialog, importDialog } from './transfer.js';
import { h, icon, esc, toast, menu, highlightSql, copyText, fmtNumber, fmtBytes } from './util.js';
import { t } from './i18n.js';

const INDEX_CHOICES = { PRIMARY: t('Primaria'), UNIQUE: t('Única'), INDEX: t('Índice'), FULLTEXT: t('Texto completo'), SPATIAL: t('Espacial') };
const FK_ACTIONS = ['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION'];
const MAINTENANCE = [['ANALYZE', t('Analizar')], ['CHECK', t('Revisar')], ['CHECKSUM', t('Checksum')], ['OPTIMIZE', t('Optimizar')], ['REPAIR', t('Reparar')], ['FLUSH', t('Vaciar caché (FLUSH)')]];
const PARTITION_MAINTENANCE = [['ANALYZE', t('Analizar')], ['CHECK', t('Revisar')], ['OPTIMIZE', t('Optimizar')], ['REBUILD', t('Reconstruir')], ['REPAIR', t('Reparar')], ['TRUNCATE', t('Vaciar')]];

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
      this.el.replaceChildren(h('div', { class: 'message-box error' }, h('h4', { html: `${icon('alert')}${t('Error')}` }), h('div', {}, error.message)));
    }
  }

  // Called after any successful change.
  changed(message = t('Estructura actualizada')) {
    toast(message, 'success');
    this.tab.loaded.data = false;
    this.load();
    this.tab.app.refreshTables();
  }

  render() {
    const { data } = this;
    const editable = !data.view;
    const actions = h('div', { class: 'structure-actions' },
      editable ? h('button', { type: 'button', class: 'btn btn-primary', html: `${icon('plus')}${t('Columna')}`, onclick: () => this.editColumn() }) : null,
      editable ? h('button', { type: 'button', class: 'btn', html: `${icon('key')}${t('Índice')}`, onclick: () => this.editIndex() }) : null,
      editable ? h('button', { type: 'button', class: 'btn', html: `${icon('link')}${t('Clave foránea')}`, onclick: () => this.editForeignKey() }) : null,
      editable ? null : h('button', { type: 'button', class: 'btn btn-primary', html: `${icon('edit')}${t('Editar definición')}`, onclick: () => this.tab.app.openObject(this.db, 'VIEW', this.table) }),
      h('button', { type: 'button', class: 'btn', html: `${icon('tool')}${t('Operaciones')}`, onclick: (e) => this.operationsMenu(e.currentTarget) }),
      h('button', { type: 'button', class: 'btn btn-ghost', html: `${icon('sparkles')}${t('Preguntar a la IA')}`, onclick: () => this.tab.app.askAI(t('Explícame la tabla `{table}` de la base `{db}`: para qué sirve, sus columnas clave, relaciones y un resumen de sus datos.', { table: this.table, db: this.db })) }),
      h('span', { class: 'flex' }),
      h('button', { type: 'button', class: 'icon-btn', title: t('Recargar'), html: icon('refresh'), onclick: () => this.load() }));

    this.bulkBar = h('div', { class: 'bulk-bar hidden' });
    this.el.replaceChildren(
      actions,
      this.infoCards(),
      h('div', { class: 'struct-head' }, h('h3', {}, t('Columnas ({n})', { n: data.columns.length })), this.bulkBar),
      this.columnsTable(editable));
    if (editable) {
      this.el.append(
        h('div', { class: 'struct-head' }, h('h3', {}, t('Índices ({n})', { n: data.indexes.length })),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('plus')}${t('Agregar índice')}`, onclick: () => this.editIndex() })),
        this.indexesTable(),
        h('div', { class: 'struct-head' }, h('h3', {}, t('Claves foráneas ({n})', { n: data.foreignKeys.length })),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('plus')}${t('Agregar clave foránea')}`, onclick: () => this.editForeignKey() })),
        this.foreignKeysTable(),
        h('div', { class: 'struct-head' }, h('h3', {}, t('Disparadores ({n})', { n: data.triggers.length })),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('plus')}${t('Agregar disparador')}`, onclick: () => this.tab.app.openObject(this.db, 'TRIGGER', null, { table: this.table }) })),
        this.triggersTable(),
        h('div', { class: 'struct-head' }, h('h3', {}, t('Particiones ({n})', { n: data.partitions.length })), this.partitionActions()),
        this.partitionsTable());
    }
    this.el.append(
      h('div', { class: 'struct-head' }, h('h3', {}, data.view ? t('Definición de la vista') : 'DDL'),
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('copy')}${t('Copiar')}`, onclick: () => copyText(data.create) })),
      h('pre', { class: 'code', html: highlightSql(data.create) }));
  }

  infoCards() {
    const s = this.data.status;
    const cards = this.data.view ? [[t('Tipo'), t('Vista')]] : [
      [t('Motor'), s.engine],
      [t('Colación'), s.collation],
      [t('Filas (aprox.)'), fmtNumber(s.rows)],
      [t('Datos'), fmtBytes(Number(s.dataLength))],
      [t('Índices'), fmtBytes(Number(s.indexLength))],
      [t('Próximo AUTO_INCREMENT'), s.autoIncrement ? fmtNumber(s.autoIncrement) : '—'],
      [t('Formato de fila'), s.rowFormat],
      [t('Actualizada'), s.updated || s.created || '—'],
    ];
    const el = h('div', { class: 'struct-info' }, cards.map(([label, value]) => h('div', { class: 'info-card' }, h('span', {}, label), h('b', { title: value ?? '' }, value ?? '—'))));
    if (s.comment) el.append(h('div', { class: 'info-card wide' }, h('span', {}, t('Comentario')), h('b', {}, s.comment)));
    return el;
  }

  columnsTable(editable) {
    const keys = this.keyBadges();
    const allBox = h('input', { type: 'checkbox', title: t('Seleccionar todas') });
    const rows = this.data.columns.map((c, i) => {
      const box = h('input', { type: 'checkbox' });
      box.addEventListener('change', () => { box.checked ? this.selected.add(c.name) : this.selected.delete(c.name); this.updateBulkBar(); });
      const tr = h('tr', {},
        editable ? h('td', { class: 'cb' }, box) : null,
        h('td', { class: 'num muted' }, i + 1),
        h('td', { class: 'name', html: `<b>${esc(c.name)}</b>${keys[c.name] || ''}` }),
        h('td', { class: 'mono type' }, c.fullType),
        h('td', { class: 'muted' }, c.collation || ''),
        h('td', {}, c.null ? t('Sí') : t('No')),
        h('td', { class: 'mono', html: defaultLabel(c) }),
        h('td', { class: 'muted' }, c.extra),
        h('td', { class: 'muted comment' }, c.comment),
        editable ? h('td', { class: 'row-actions' },
          h('button', { type: 'button', class: 'icon-btn', title: t('Editar columna'), html: icon('edit'), onclick: () => this.editColumn(c) }),
          h('button', { type: 'button', class: 'icon-btn', title: t('Más acciones'), html: icon('more'), onclick: (e) => this.columnMenu(e.currentTarget, c) })) : null);
      if (editable) tr.addEventListener('dblclick', (e) => { if (!e.target.closest('input,button')) this.editColumn(c); });
      tr.box = box;
      return tr;
    });
    allBox.addEventListener('change', () => {
      rows.forEach((tr, i) => { tr.box.checked = allBox.checked; allBox.checked ? this.selected.add(this.data.columns[i].name) : this.selected.delete(this.data.columns[i].name); });
      this.updateBulkBar();
    });
    return h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
      h('thead', {}, h('tr', {}, editable ? h('th', { class: 'cb' }, allBox) : null, h('th', {}, '#'), h('th', {}, t('Nombre')), h('th', {}, t('Tipo')), h('th', {}, t('Colación')),
        h('th', {}, t('Nulo')), h('th', {}, t('Predeterminado')), h('th', {}, t('Extra')), h('th', {}, t('Comentario')), editable ? h('th', {}) : null)),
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
      h('span', {}, count === 1 ? t('{count} seleccionada:', { count }) : t('{count} seleccionadas:', { count })),
      ...Object.entries(INDEX_CHOICES).map(([choice, label]) => h('button', { type: 'button', class: 'btn btn-sm', onclick: () => this.quickIndex(choice, columns) }, label)),
      h('button', { type: 'button', class: 'btn btn-sm danger-text', html: `${icon('trash')}${t('Eliminar')}`, onclick: () => this.dropColumns([...this.selected]) }));
  }

  columnMenu(anchor, column) {
    const rect = anchor.getBoundingClientRect();
    const q = (s) => '`' + s.replace(/`/g, '``') + '`';
    menu(rect.left, rect.bottom + 4, [
      { label: t('Editar columna'), icon: 'edit', onClick: () => this.editColumn(column) },
      '-',
      ...Object.entries(INDEX_CHOICES).map(([choice, label]) => ({ label: t('Agregar {label}', { label: label.toLowerCase() }), icon: 'key', onClick: () => this.quickIndex(choice, [{ name: column.name }]) })),
      '-',
      { label: t('Valores distintos'), icon: 'chart', onClick: () => this.tab.app.openQuery(`SELECT ${q(column.name)}, COUNT(*) AS total\nFROM ${q(this.db)}.${q(this.table)}\nGROUP BY ${q(column.name)}\nORDER BY total DESC\nLIMIT 100;`) },
      { label: t('Copiar nombre'), icon: 'copy', onClick: () => copyText(column.name) },
      '-',
      { label: t('Eliminar columna'), icon: 'trash', danger: true, onClick: () => this.dropColumns([column.name]) },
    ]);
  }

  quickIndex(choice, columns) {
    sqlConfirm({
      db: this.db, table: this.table, op: 'index',
      input: { choice, columns, original: choice === 'PRIMARY' && this.data.indexes.some((i) => i.choice === 'PRIMARY') ? 'PRIMARY' : '' },
      title: t('Agregar {label}', { label: INDEX_CHOICES[choice].toLowerCase() }),
      message: choice === 'PRIMARY' && this.data.indexes.some((i) => i.choice === 'PRIMARY') ? t('La clave primaria actual se reemplazará.') : '',
      onDone: () => this.changed(t('Índice creado')),
    });
  }

  dropColumns(names) {
    sqlConfirm({
      db: this.db, table: this.table, op: 'dropColumns', input: { columns: names },
      title: names.length === 1 ? t('Eliminar columna {name}', { name: names[0] }) : t('Eliminar {n} columnas', { n: names.length }),
      message: t('Los datos de estas columnas se perderán para siempre.'),
      danger: true, okLabel: t('Eliminar'),
      onDone: () => this.changed(t('Columna eliminada')),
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
      const name = input(c.name, { placeholder: t('nombre_columna') });
      const type = select(typeOptions(options), c.type);
      const length = input(c.length, { placeholder: t('ej. 255, 10,2 o \'a\',\'b\''), class: 'input mono' });
      const defaultTypes = ['NONE', 'USER_DEFINED', 'NULL', 'CURRENT_TIMESTAMP', ...(options.uuid ? ['UUID'] : [])];
      const defaultType = select(opts(defaultTypes, { NONE: t('Ninguno'), USER_DEFINED: t('Definido:'), UUID: 'UUID()' }), c.defaultType);
      const defaultValue = input(c.defaultType === 'USER_DEFINED' ? c.defaultValue : '', { placeholder: t('valor') });
      const collation = select(collationOptions(options, t('Predeterminada de la tabla')), c.collation);
      const attribute = select(opts(options.attributes), c.attribute);
      const nullable = checkbox(t('Permite NULL'), c.null);
      const autoIncrement = checkbox('AUTO_INCREMENT', c.autoIncrement);
      const index = select(opts(['', ...Object.keys(INDEX_CHOICES)], { '': t('Sin índice'), ...INDEX_CHOICES }), '');
      const comment = input(c.comment);
      const virtuality = select(opts(['', ...options.virtualities], { '': t('No (columna normal)') }), c.virtuality);
      const expression = input(c.expression, { class: 'input mono', placeholder: t('ej. CONCAT(nombre, \' \', apellido)') });
      const others = this.data.columns.filter((x) => !column || x.name !== column.name);
      const position = select([
        { value: '', label: column ? t('Mantener posición') : t('Al final') },
        { value: '-first', label: t('Al principio') },
        ...others.map((x) => ({ value: x.name, label: t('Después de {name}', { name: x.name }) })),
      ], '');

      const sync = () => {
        defaultValue.classList.toggle('hidden', defaultType.value !== 'USER_DEFINED');
        expression.closest('.field').classList.toggle('hidden', !virtuality.value);
      };
      const fields = h('div', { class: 'struct-form' },
        h('div', { class: 'field-grid' }, field(t('Nombre'), name), field(t('Tipo'), type)),
        h('div', { class: 'field-grid' },
          field(t('Longitud / valores'), length, { help: t('Para ENUM y SET: \'a\',\'b\',\'c\'') }),
          field(t('Predeterminado'), h('div', { class: 'field-row' }, defaultType, defaultValue))),
        h('div', { class: 'field-grid' }, field(t('Colación'), collation), field(t('Atributos'), attribute)),
        h('div', { class: 'field-row checks' }, nullable.el, autoIncrement.el),
        h('div', { class: 'field-grid' }, field(t('Comentario'), comment), field(t('Posición'), position)),
        h('div', { class: 'field-grid' },
          column ? field(t('Columna virtual'), virtuality) : field(t('Índice'), index),
          column ? h('div') : field(t('Columna virtual'), virtuality)),
        field(t('Expresión de la columna virtual'), expression));
      fields.addEventListener('change', sync);
      sync();

      sqlForm({
        db: this.db, table: this.table,
        title: column ? t('Editar columna {name}', { name: column.name }) : t('Agregar columna'),
        op: column ? 'editColumn' : 'addColumn',
        fields,
        collect: () => ({
          original: column?.name, name: name.value, type: type.value, length: length.value,
          defaultType: defaultType.value, defaultValue: defaultValue.value, collation: collation.value,
          attribute: attribute.value, null: nullable.box.checked, autoIncrement: autoIncrement.box.checked,
          index: index.value, comment: comment.value, virtuality: virtuality.value, expression: expression.value,
          position: position.value,
        }),
        okLabel: column ? t('Guardar cambios') : t('Agregar columna'),
        width: 720,
        onDone: () => this.changed(column ? t('Columna actualizada') : t('Columna agregada')),
      });
    });
  }

  indexesTable() {
    const { indexes } = this.data;
    if (!indexes.length) return h('div', { class: 'muted struct-empty' }, t('Sin índices. Una clave primaria acelera las búsquedas y permite editar filas de forma segura.'));
    return h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
      h('thead', {}, h('tr', {}, h('th', {}, t('Nombre')), h('th', {}, t('Tipo')), h('th', {}, t('Columnas')), h('th', {}, t('Cardinalidad')), h('th', {}, t('Método')), h('th', {}, t('Comentario')), h('th', {}))),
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
            h('button', { type: 'button', class: 'icon-btn', title: t('Editar índice'), html: icon('edit'), onclick: () => this.editIndex(index) }),
            h('button', { type: 'button', class: 'icon-btn danger-text', title: t('Eliminar índice'), html: icon('trash'), onclick: () => this.dropIndex(index) })));
        tr.addEventListener('dblclick', () => this.editIndex(index));
        return tr;
      }))));
  }

  editIndex(index = null) {
    const names = this.data.columns.map((c) => c.name);
    const choice = select(opts(Object.keys(INDEX_CHOICES), INDEX_CHOICES), index?.choice || 'INDEX');
    const name = input(index && index.choice !== 'PRIMARY' ? index.name : '', { placeholder: t('Automático') });
    const using = select(opts(['', 'BTREE', 'HASH'], { '': t('Predeterminado') }), index?.type && ['BTREE', 'HASH'].includes(index.type) ? index.type : '');
    const comment = input(index?.comment || '');
    const columns = columnList(names, (index?.columns || []).filter((c) => c.name).map((c) => ({ name: c.name, subPart: c.subPart || '' })),
      (row) => ({ subPart: input(row.subPart || '', { class: 'input mono sub-part', placeholder: t('Prefijo'), title: t('Longitud del prefijo (opcional, para columnas de texto)') }) }),
      t('Agregar columna'));
    const sync = () => {
      name.disabled = choice.value === 'PRIMARY';
      using.closest('.field').classList.toggle('hidden', ['FULLTEXT', 'SPATIAL'].includes(choice.value));
    };
    const fields = h('div', { class: 'struct-form' },
      h('div', { class: 'field-grid' }, field(t('Tipo'), choice), field(t('Nombre'), name)),
      field(t('Columnas (en orden)'), columns, { help: t('El orden importa: el índice sirve para búsquedas que usan las primeras columnas.') }),
      h('div', { class: 'field-grid' }, field(t('Método'), using), field(t('Comentario'), comment)));
    fields.addEventListener('change', sync);
    sync();
    sqlForm({
      db: this.db, table: this.table,
      title: index ? t('Editar índice {name}', { name: index.name }) : t('Agregar índice'),
      op: 'index',
      fields,
      collect: () => ({ choice: choice.value, name: name.value, using: using.value, comment: comment.value, columns: columns.read(), original: index?.name || '' }),
      okLabel: index ? t('Guardar índice') : t('Crear índice'),
      onDone: () => this.changed(index ? t('Índice actualizado') : t('Índice creado')),
    });
  }

  dropIndex(index) {
    sqlConfirm({
      db: this.db, table: this.table, op: 'dropIndex', input: { name: index.name },
      title: t('Eliminar índice {name}', { name: index.name }),
      message: index.choice === 'PRIMARY' ? t('Sin clave primaria, las ediciones de filas identificarán cada fila por todas sus columnas.') : '',
      danger: true, okLabel: t('Eliminar'),
      onDone: () => this.changed(t('Índice eliminado')),
    });
  }

  foreignKeysTable() {
    const keys = this.data.foreignKeys;
    if (!keys.length) {
      const innodb = /innodb/i.test(this.data.status.engine || '');
      return h('div', { class: 'muted struct-empty' }, innodb ? t('Sin claves foráneas.') : t('El motor {engine} no aplica claves foráneas; usa InnoDB (Operaciones → Opciones de tabla).', { engine: this.data.status.engine || '' }));
    }
    return h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
      h('thead', {}, h('tr', {}, h('th', {}, t('Nombre')), h('th', {}, t('Columnas')), h('th', {}, t('Referencia')), h('th', {}, 'ON DELETE'), h('th', {}, 'ON UPDATE'), h('th', {}))),
      h('tbody', {}, keys.map((fk) => h('tr', {},
        h('td', { class: 'name' }, h('b', {}, fk.name)),
        h('td', { class: 'mono' }, fk.columns.join(', ')),
        h('td', { class: 'mono' }, `${fk.refDb === this.db ? '' : fk.refDb + '.'}${fk.refTable} (${fk.refColumns.join(', ')})`),
        h('td', {}, fk.onDelete),
        h('td', {}, fk.onUpdate),
        h('td', { class: 'row-actions' },
          h('button', { type: 'button', class: 'icon-btn', title: t('Editar'), html: icon('edit'), onclick: () => this.editForeignKey(fk) }),
          h('button', { type: 'button', class: 'icon-btn danger-text', title: t('Eliminar'), html: icon('trash'), onclick: () => this.dropForeignKey(fk) }),
          h('button', { type: 'button', class: 'icon-btn', title: t('Abrir tabla referenciada'), html: icon('external'), onclick: () => this.tab.app.openTable(fk.refDb, fk.refTable, 'structure') })))))));
  }

  editForeignKey(fk = null) {
    const app = this.tab.app;
    const name = input(fk?.name || '', { placeholder: t('Automático') });
    const refDb = select(opts(app.state.databases), fk?.refDb || this.db);
    const refTable = select([], '');
    const onDelete = select(opts(['', ...FK_ACTIONS], { '': t('Predeterminado (RESTRICT)') }), fk?.onDelete || '');
    const onUpdate = select(opts(['', ...FK_ACTIONS], { '': t('Predeterminado (RESTRICT)') }), fk?.onUpdate || '');
    let refColumnsByTable = {};
    const refSelect = (value) => select(opts(['', ...(refColumnsByTable[refTable.value] || []).map((c) => c.name)], { '': t('Columna referenciada…') }), value || '');
    const pairs = (fk?.columns || []).map((c, i) => ({ name: c, ref: fk.refColumns[i] }));
    const columns = columnList(this.data.columns.map((c) => c.name), pairs, (row) => ({ arrow: h('span', { class: 'muted', html: '→' }), ref: refSelect(row.ref) }), t('Agregar columna'));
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
        refTable.replaceChildren(...opts(['', ...tables], { '': t('Elige tabla…') }).map((o) => h('option', { value: o.value }, o.label)));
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
      h('div', { class: 'field-grid' }, field(t('Nombre de la restricción'), name), h('div')),
      h('div', { class: 'field-grid' }, field(t('Base de datos referenciada'), refDb), field(t('Tabla referenciada'), refTable)),
      field(t('Columnas → columnas referenciadas'), columns, { help: t('Las columnas deben tener el mismo tipo y la referenciada debe estar indexada.') }),
      h('div', { class: 'field-grid' }, field('ON DELETE', onDelete), field('ON UPDATE', onUpdate)));
    sqlForm({
      db: this.db, table: this.table,
      title: fk ? t('Editar clave foránea {name}', { name: fk.name }) : t('Agregar clave foránea'),
      op: 'foreignKey',
      fields,
      collect: () => {
        const list = columns.read();
        return { name: name.value, refDb: refDb.value, refTable: refTable.value, columns: list.map((r) => r.name), refColumns: list.map((r) => r.ref), onDelete: onDelete.value, onUpdate: onUpdate.value, original: fk?.name || '' };
      },
      okLabel: fk ? t('Guardar') : t('Crear clave foránea'),
      width: 720,
      onDone: () => this.changed(fk ? t('Clave foránea actualizada') : t('Clave foránea creada')),
    });
  }

  dropForeignKey(fk) {
    sqlConfirm({
      db: this.db, table: this.table, op: 'dropForeignKey', input: { name: fk.name },
      title: t('Eliminar clave foránea {name}', { name: fk.name }), danger: true, okLabel: t('Eliminar'),
      onDone: () => this.changed(t('Clave foránea eliminada')),
    });
  }

  triggersTable() {
    const { triggers } = this.data;
    if (!triggers.length) return h('div', { class: 'muted struct-empty' }, t('Sin disparadores. Ejecutan SQL automáticamente antes o después de un INSERT, UPDATE o DELETE.'));
    const open = (trigger) => this.tab.app.openObject(this.db, 'TRIGGER', trigger.name);
    return h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
      h('thead', {}, h('tr', {}, h('th', {}, t('Nombre')), h('th', {}, t('Momento')), h('th', {}, t('Evento')), h('th', {}, t('Sentencia')), h('th', {}, t('Definidor')), h('th', {}))),
      h('tbody', {}, triggers.map((trigger) => {
        const tr = h('tr', {},
          h('td', { class: 'name' }, h('b', {}, trigger.name)),
          h('td', {}, trigger.timing),
          h('td', {}, trigger.event),
          h('td', { class: 'mono comment', title: trigger.statement }, trigger.statement.replace(/\s+/g, ' ')),
          h('td', { class: 'muted' }, trigger.definer),
          h('td', { class: 'row-actions' },
            h('button', { type: 'button', class: 'icon-btn', title: t('Editar disparador'), html: icon('edit'), onclick: () => open(trigger) }),
            h('button', { type: 'button', class: 'icon-btn danger-text', title: t('Eliminar disparador'), html: icon('trash'), onclick: () => this.dropTrigger(trigger) })));
        tr.addEventListener('dblclick', () => open(trigger));
        return tr;
      }))));
  }

  dropTrigger(trigger) {
    sqlConfirm({
      db: this.db, op: 'dropObject', input: { type: 'TRIGGER', name: trigger.name },
      title: t('Eliminar disparador {name}', { name: trigger.name }), danger: true, okLabel: t('Eliminar'),
      onDone: () => this.changed(t('Disparador eliminado')),
    });
  }

  partitionActions() {
    const partitioned = this.data.partitions.length > 0;
    const table = '`' + this.table.replace(/`/g, '``') + '`';
    const template = `-- ${t('Ajusta la columna y los rangos. La columna debe formar parte de cada clave primaria/única.')}\nALTER TABLE ${table}\nPARTITION BY RANGE (YEAR(fecha)) (\n  PARTITION p2024 VALUES LESS THAN (2025),\n  PARTITION p2025 VALUES LESS THAN (2026),\n  PARTITION pmax VALUES LESS THAN MAXVALUE\n);`;
    return h('div', { class: 'field-row' },
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('code')}${partitioned ? t('Reparticionar…') : t('Particionar…')}`, onclick: () => this.tab.app.openQuery(template, t('Particionar {table}', { table: this.table })) }),
      partitioned ? h('button', { type: 'button', class: 'btn btn-sm btn-ghost danger-text', html: `${icon('x')}${t('Quitar particionado')}`, onclick: () => sqlConfirm({
        db: this.db, table: this.table, op: 'removePartitioning',
        title: t('Quitar particionado de {table}', { table: this.table }), message: t('Los datos se conservan; la tabla deja de estar dividida en particiones.'),
        onDone: () => this.changed(t('Particionado eliminado')),
      }) }) : null);
  }

  partitionsTable() {
    const { partitions } = this.data;
    if (!partitions.length) return h('div', { class: 'muted struct-empty' }, t('La tabla no está particionada.'));
    const selected = new Set();
    const bar = h('div', { class: 'bulk-bar hidden' });
    const updateBar = () => {
      bar.classList.toggle('hidden', !selected.size);
      const list = [...selected];
      bar.replaceChildren(h('span', {}, list.length === 1 ? t('{count} seleccionada:', { count: list.length }) : t('{count} seleccionadas:', { count: list.length })),
        ...PARTITION_MAINTENANCE.map(([kind, label]) => h('button', { type: 'button', class: 'btn btn-sm', onclick: () => this.partitionMaintenance(kind, label, list) }, label)),
        h('button', { type: 'button', class: 'btn btn-sm danger-text', html: `${icon('trash')}${t('Eliminar')}`, onclick: () => this.partitionMaintenance('DROP', t('Eliminar particiones'), list) }));
    };
    const first = partitions[0];
    return h('div', {},
      h('div', { class: 'muted', style: 'margin:0 0 8px' }, `${t('Método: {method}', { method: first.method })}${first.expression ? ` (${first.expression})` : ''}`),
      bar,
      h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
        h('thead', {}, h('tr', {}, h('th', { class: 'cb' }), h('th', {}, t('Partición')), h('th', {}, t('Subpartición')), h('th', {}, t('Valores')), h('th', {}, t('Filas')), h('th', {}, t('Datos')), h('th', {}, t('Índices')), h('th', {}, t('Comentario')))),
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
      message: kind === 'DROP' ? t('Las particiones y sus filas se eliminarán para siempre.') : kind === 'TRUNCATE' ? t('Se borrarán todas las filas de estas particiones.') : '',
      onDone: (results) => this.maintenanceDone(label, results),
    });
  }

  operationsMenu(anchor) {
    const rect = anchor.getBoundingClientRect();
    const view = this.data.view;
    menu(rect.left, rect.bottom + 4, [
      view ? null : { label: t('Opciones de tabla…'), icon: 'settings', meta: t('motor, colación, comentario'), onClick: () => this.tableOptions() },
      { label: t('Renombrar o mover…'), icon: 'edit', onClick: () => this.renameTable() },
      view ? null : { label: t('Copiar tabla…'), icon: 'copy', onClick: () => this.copyTable() },
      '-',
      { label: t('Exportar…'), icon: 'download', onClick: () => exportDialog(this.tab.app, { db: this.db, table: this.table }) },
      view ? null : { label: t('Importar…'), icon: 'upload', onClick: () => importDialog(this.tab.app, { db: this.db, table: this.table }) },
      view ? null : '-',
      ...(view ? [] : MAINTENANCE.map(([kind, label]) => ({ label, icon: 'tool', onClick: () => this.maintenance(kind, label) }))),
      '-',
      view ? null : { label: t('Vaciar tabla (TRUNCATE)'), icon: 'trash', danger: true, onClick: () => this.truncate() },
      { label: view ? t('Eliminar vista') : t('Eliminar tabla'), icon: 'trash', danger: true, onClick: () => this.dropTable() },
      '-',
      { label: t('Abrir operaciones en phpMyAdmin clásico'), icon: 'external', onClick: () => window.open(this.tab.classicUrl('/table/operations'), '_blank') },
    ]);
  }

  tableOptions() {
    this.withOptions((options) => {
      const s = this.data.status;
      const comment = input(s.comment);
      const engine = select(engineOptions(options, s.engine || ''), s.engine || '');
      const collation = select(collationOptions(options, s.collation || ''), s.collation || '');
      const convert = checkbox(t('Convertir también todas las columnas de texto a esta colación'));
      const autoIncrement = input(s.autoIncrement ?? '', { class: 'input mono' });
      const fields = h('div', { class: 'struct-form' },
        field(t('Comentario de la tabla'), comment),
        h('div', { class: 'field-grid' }, field(t('Motor de almacenamiento'), engine), field(t('Próximo AUTO_INCREMENT'), autoIncrement)),
        field(t('Colación predeterminada'), collation),
        h('div', { class: 'field-row checks' }, convert.el));
      sqlForm({
        db: this.db, table: this.table, title: t('Opciones de tabla'), op: 'tableOptions', fields,
        collect: () => ({ comment: comment.value, engine: engine.value, collation: collation.value, convert: convert.box.checked, autoIncrement: autoIncrement.value }),
        okLabel: t('Aplicar'),
        onDone: () => this.changed(t('Opciones actualizadas')),
      });
    });
  }

  targetFields(nameValue) {
    const targetDb = select(opts(this.tab.app.state.databases), this.db);
    const name = input(nameValue);
    return { targetDb, name, el: h('div', { class: 'field-grid' }, field(t('Base de datos'), targetDb), field(t('Nombre'), name)) };
  }

  renameTable() {
    const target = this.targetFields(this.table);
    sqlForm({
      db: this.db, table: this.table, title: t('Renombrar o mover {table}', { table: this.table }), op: 'renameTable',
      fields: h('div', { class: 'struct-form' }, target.el),
      collect: () => ({ targetDb: target.targetDb.value, name: target.name.value }),
      okLabel: t('Renombrar'),
      onDone: () => {
        toast(t('Tabla renombrada'), 'success');
        this.tab.app.closeTab(this.tab, true);
        this.tab.app.refreshTables();
        this.tab.app.openTable(target.targetDb.value, target.name.value.trim(), 'structure');
      },
    });
  }

  copyTable() {
    const target = this.targetFields(this.table + '_copia');
    const withData = checkbox(t('Copiar también los datos'), true);
    sqlForm({
      db: this.db, table: this.table, title: t('Copiar {table}', { table: this.table }), op: 'copyTable',
      fields: h('div', { class: 'struct-form' }, target.el, h('div', { class: 'field-row checks' }, withData.el),
        h('div', { class: 'help' }, t('Copia columnas e índices. Las claves foráneas y los disparadores no se copian.'))),
      collect: () => ({ targetDb: target.targetDb.value, name: target.name.value, withData: withData.box.checked }),
      okLabel: t('Copiar'),
      onDone: () => {
        toast(t('Tabla copiada'), 'success');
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
    if (!result) { this.changed(t('{label}: listo', { label })); return; }
    resultModal(label, result);
    this.load();
  }

  truncate() {
    sqlConfirm({
      db: this.db, table: this.table, op: 'truncate',
      title: t('Vaciar {table}', { table: this.table }),
      message: t('Se borrarán TODAS las filas de {table} (~{rows}). No se puede deshacer.', { table: this.table, rows: fmtNumber(this.data.status.rows) }),
      danger: true, okLabel: t('Vaciar tabla'),
      onDone: () => this.changed(t('Tabla vaciada')),
    });
  }

  dropTable() {
    const view = this.data.view;
    sqlConfirm({
      db: this.db, table: this.table, op: 'dropTable', input: { view },
      title: view ? t('Eliminar vista {name}', { name: this.table }) : t('Eliminar tabla {name}', { name: this.table }),
      message: view ? t('La vista se eliminará (los datos de las tablas no se tocan).') : t('La tabla {table} y todos sus datos se eliminarán para siempre.', { table: this.table }),
      danger: true, okLabel: t('Eliminar'),
      onDone: () => {
        toast(view ? t('Vista eliminada') : t('Tabla eliminada'), 'success');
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
    const name = input('', { placeholder: t('nombre_tabla') });
    const engine = select(engineOptions(options, t('Predeterminado del servidor')), '');
    const collation = select(collationOptions(options, t('Predeterminada de la base de datos')), '');
    const comment = input('');
    sqlForm({
      db, title: t('Nueva tabla en {db}', { db }), op: 'createTable',
      fields: h('div', { class: 'struct-form' },
        field(t('Nombre'), name),
        h('div', { class: 'field-grid' }, field(t('Motor'), engine), field(t('Colación'), collation)),
        field(t('Comentario'), comment),
        h('div', { class: 'help' }, t('Se crea con una clave primaria id AUTO_INCREMENT; después agrega columnas e índices en Estructura.'))),
      collect: () => ({ name: name.value, engine: engine.value, collation: collation.value, comment: comment.value }),
      okLabel: t('Crear tabla'),
      onDone: async () => {
        toast(t('Tabla creada'), 'success');
        await app.refreshTables();
        app.openTable(db, name.value.trim(), 'structure');
      },
    });
  }).catch((error) => toast(error.message, 'error'));
}
