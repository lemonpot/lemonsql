// Table tab: paginated, filterable, editable data grid plus structure view.

import { api, settings, saveSettings, config } from './api.js';
import { Grid } from './grid.js';
import { StructureView } from './structure.js';
import { h, icon, esc, toast, modal, confirmDialog, highlightSql, copyText, fmtNumber, fmtRows, mod } from './util.js';
import { t } from './i18n.js';

export class TableTab {
  constructor(app, { db, table, mode = 'data' }) {
    this.app = app;
    this.type = 'table';
    this.db = db;
    this.table = table;
    this.title = table;
    this.mode = mode;
    this.offset = 0;
    this.total = 0;
    this.where = '';
    this.sort = null;
    this.loaded = { data: false, structure: false };
    this.panel = h('div', { class: 'panel' });
    this.build();
  }

  serialize() {
    return { type: 'table', db: this.db, table: this.table, mode: this.mode };
  }

  classicUrl(route) {
    return config.classicUrl.replace('route=/', 'route=' + route)
      + '&db=' + encodeURIComponent(this.db) + '&table=' + encodeURIComponent(this.table);
  }

  build() {
    this.seg = h('div', { class: 'seg' },
      h('button', { type: 'button', 'data-mode': 'data', html: `${icon('table')}${t('Datos')}`, onclick: () => this.setMode('data') }),
      h('button', { type: 'button', 'data-mode': 'structure', html: `${icon('columns')}${t('Estructura')}`, onclick: () => this.setMode('structure') }));

    this.filterInput = h('input', { type: 'text', placeholder: "id > 10 AND estado = 'activo'", spellcheck: 'false' });
    this.filterInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.applyFilter(this.filterInput.value);
      if (e.key === 'Escape') { this.filterInput.value = ''; this.applyFilter(''); }
    });
    this.pagerLabel = h('span');
    this.prevBtn = h('button', { type: 'button', class: 'icon-btn', title: t('Página anterior'), html: icon('left'), onclick: () => this.page(-1) });
    this.nextBtn = h('button', { type: 'button', class: 'icon-btn', title: t('Página siguiente'), html: icon('right'), onclick: () => this.page(1) });
    const pageSize = h('select', { title: t('Filas por página') }, [100, 200, 500, 1000].map((n) => h('option', { value: n, selected: n === settings.pageSize }, n)));
    pageSize.addEventListener('change', async () => {
      if (!(await this.confirmDiscard())) { pageSize.value = settings.pageSize; return; }
      saveSettings({ pageSize: Number(pageSize.value) });
      this.offset = 0;
      this.load();
    });

    this.dataTools = h('div', { style: 'display:contents' },
      h('label', { class: 'filter', title: t('Filtro SQL (Enter para aplicar, Esc para limpiar)') }, h('b', {}, 'WHERE'), this.filterInput),
      h('button', { type: 'button', class: 'icon-btn', title: t('Recargar'), html: icon('refresh'), onclick: () => this.load() }),
      h('button', { type: 'button', class: 'icon-btn', title: t('Agregar fila'), html: icon('plus'), onclick: () => this.grid.addRow() }),
      h('button', { type: 'button', class: 'icon-btn', title: t('Eliminar filas seleccionadas'), html: icon('trash'), onclick: () => this.grid.deleteSelectedRows() }),
      h('span', { class: 'flex' }),
      h('span', { class: 'pager' }, this.prevBtn, this.pagerLabel, this.nextBtn, pageSize));

    const toolbar = h('div', { class: 'toolbar' }, this.seg, h('span', { class: 'sep' }), this.dataTools,
      h('a', { class: 'icon-btn', href: this.classicUrl('/table/structure'), target: '_blank', rel: 'noopener', title: t('Abrir en phpMyAdmin clásico'), html: icon('external') }));

    this.dataView = h('div', { class: 'results-body' });
    this.grid = new Grid(this.dataView, {
      editable: true,
      onChange: (count) => this.updateCommitBar(count),
      onSort: async (column, dir) => {
        if (!(await this.confirmDiscard())) return;
        this.sort = { column, dir };
        this.offset = 0;
        this.load();
      },
      onFilter: (column, value) => {
        const condition = value === null ? `\`${column}\` IS NULL` : `\`${column}\` = '${String(value).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
        this.filterInput.value = condition;
        this.applyFilter(condition);
      },
    });
    this.structure = new StructureView(this);
    this.structureView = this.structure.el;

    this.commitCount = h('span', { class: 'count' });
    this.commitBar = h('div', { class: 'commit-bar hidden' },
      this.commitCount,
      h('span', { class: 'flex' }),
      h('button', { type: 'button', class: 'btn btn-ghost', html: `${icon('code')}${t('Ver SQL')}`, onclick: () => this.preview() }),
      h('button', { type: 'button', class: 'btn', html: `${icon('undo')}${t('Descartar')}`, onclick: () => this.grid.discard() }),
      h('button', { type: 'button', class: 'btn btn-primary', html: `${icon('save')}${t('Guardar cambios')} <kbd>${mod}S</kbd>`, onclick: () => this.save() }));
    this.statusbar = h('div', { class: 'statusbar' });

    this.panel.append(toolbar, this.dataView, this.structureView, this.commitBar, this.statusbar);
    this.setMode(this.mode, false);
  }

  onShow() {
    if (!this.loaded[this.mode]) this.mode === 'data' ? this.load() : this.loadStructure();
  }

  setMode(mode, load = true) {
    this.mode = mode;
    this.seg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    this.dataTools.classList.toggle('hidden', mode !== 'data');
    this.dataView.classList.toggle('hidden', mode !== 'data');
    this.structureView.classList.toggle('hidden', mode !== 'structure');
    this.statusbar.classList.toggle('hidden', mode !== 'data');
    this.updateCommitBar(this.grid.changeCount());
    if (load) this.onShow();
    this.app.persist();
  }

  async confirmDiscard() {
    if (!this.grid.changeCount()) return true;
    const ok = await confirmDialog(t('Cambios sin guardar'), t('Tienes cambios pendientes en esta tabla. ¿Descartarlos?'), { okLabel: t('Descartar'), danger: true });
    if (ok) this.grid.discard();
    return ok;
  }

  async applyFilter(where) {
    if (!(await this.confirmDiscard())) return;
    this.where = where.trim();
    this.offset = 0;
    this.load();
  }

  async page(direction) {
    if (!(await this.confirmDiscard())) return;
    this.offset = Math.max(0, this.offset + direction * settings.pageSize);
    this.load();
  }

  async load() {
    this.loaded.data = true;
    this.dataView.querySelector('.message-box')?.remove();
    this.dataView.prepend(h('div', { class: 'loading-bar' }));
    try {
      const data = await api('browse', {
        db: this.db,
        table: this.table,
        offset: this.offset,
        limit: settings.pageSize,
        where: this.where,
        orderBy: this.sort ? this.sort.column : '',
        orderDir: this.sort ? this.sort.dir : '',
      });
      if (data.error) throw new Error(data.error);
      data.columns.forEach((column) => { column.pk = data.primaryKey.includes(column.name); });
      this.total = data.total;
      this.primaryKey = data.primaryKey;
      this.grid.el.classList.remove('hidden');
      this.grid.setData({ columns: data.columns, rows: data.rows, primaryKey: data.primaryKey, sort: this.sort });
      this.updatePager(data.rows.length);
      this.statusbar.innerHTML = `<span class="stat">${icon('rows')}${fmtRows(data.rows.length)}</span>`
        + `<span class="stat">${icon('clock')}${data.time} ms</span>`
        + (data.primaryKey.length ? `<span class="stat">${icon('pk')}PK: ${esc(data.primaryKey.join(', '))}</span>` : `<span class="stat" style="color:var(--warning)">${icon('alert')}${t('Sin clave primaria: las ediciones identifican la fila por todas sus columnas')}</span>`)
        + `<span class="flex"></span><span class="muted">${t('Doble clic para editar · clic derecho para más opciones')}</span>`;
    } catch (error) {
      this.grid.el.classList.add('hidden');
      this.dataView.append(h('div', { class: 'message-box error' }, h('h4', { html: `${icon('alert')}${t('No se pudieron cargar los datos')}` }), h('div', {}, error.message)));
    } finally {
      this.dataView.querySelector('.loading-bar')?.remove();
    }
  }

  updatePager(count) {
    const from = count ? this.offset + 1 : 0;
    this.pagerLabel.textContent = t('{from}–{to} de {total}', { from: fmtNumber(from), to: fmtNumber(this.offset + count), total: fmtNumber(this.total) });
    this.prevBtn.disabled = this.offset === 0;
    this.nextBtn.disabled = this.offset + count >= this.total && count < settings.pageSize;
  }

  updateCommitBar(count) {
    this.commitBar.classList.toggle('hidden', !count || this.mode !== 'data');
    this.commitCount.innerHTML = `${icon('wand')}${count === 1 ? t('{n} cambio pendiente', { n: count }) : t('{n} cambios pendientes', { n: count })}`;
    const tab = this.app.tabElement(this);
    if (tab) tab.classList.toggle('dirty', count > 0);
  }

  async preview() {
    try {
      const data = await api('save', { db: this.db, table: this.table, changes: this.grid.getChanges(), execute: false });
      const sql = data.statements.join(';\n') + ';';
      modal({
        title: t('SQL que se ejecutará'),
        width: 760,
        body: h('pre', { class: 'code', style: 'max-height:60vh', html: highlightSql(sql) }),
        actions: [
          { label: t('Copiar'), onClick: () => copyText(sql) },
          { label: t('Guardar cambios'), kind: 'primary', onClick: (close) => { close(); this.save(); } },
        ],
      });
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async save() {
    const changes = this.grid.getChanges();
    if (!changes.length || this.saving) return;
    this.saving = true;
    try {
      const data = await api('save', { db: this.db, table: this.table, changes, execute: true });
      if (data.error) {
        modal({
          title: t('No se pudieron guardar los cambios'),
          width: 680,
          body: h('div', {},
            h('div', { class: 'message-box error', style: 'margin:0 0 12px' }, h('h4', { html: `${icon('alert')}${t('Error de MySQL')}` }), h('div', {}, data.error)),
            h('div', { class: 'muted', style: 'margin-bottom:6px' }, t('Sentencia que falló (se revirtió la transacción):')),
            h('pre', { class: 'code', html: highlightSql(data.failed) })),
          actions: [{ label: t('Cerrar'), kind: 'primary' }],
        });
        return;
      }
      toast(t('Cambios guardados · {rows} afectadas', { rows: fmtRows(data.affected) }), 'success');
      this.grid.discard();
      this.load();
      this.app.refreshTables();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      this.saving = false;
    }
  }

  loadStructure() {
    this.loaded.structure = true;
    this.structure.load();
  }
}
