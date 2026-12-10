// Server tab: databases, users, processes, status and variables. Database
// operations are exported for the sidebar menu too.

import { api, config } from './api.js';
import { structureOptions, sqlForm, sqlConfirm, field, input, checkbox, collationOptions, select, errorBox } from './forms.js';
import { exportDialog, importDialog } from './transfer.js';
import { usersSection } from './users.js';
import { h, icon, toast, fmtNumber, fmtBytes, fmtCompact } from './util.js';
import { t, locale } from './i18n.js';

const SECTIONS = {
  databases: [t('Bases de datos'), 'database'],
  users: [t('Usuarios'), 'users'],
  processes: [t('Procesos'), 'activity'],
  status: [t('Estado'), 'chart'],
  variables: ['Variables', 'sliders'],
};
const PROCESS_REFRESH = 5000;

function classicUrl(route, params) {
  return config.classicUrl.replace('route=/', 'route=' + route) + '&' + new URLSearchParams(params);
}

function duration(seconds) {
  const s = Number(seconds) || 0;
  const d = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? t('{d} d {hours} h', { d, hours }) : hours ? t('{hours} h {m} min', { hours, m }) : t('{m} min', { m });
}

// Filter input that hides the rows whose text does not match.
export function rowFilter(rows, placeholder) {
  const el = input('', { placeholder, type: 'search' });
  el.addEventListener('input', () => {
    const value = el.value.toLowerCase();
    rows.forEach((tr) => tr.classList.toggle('hidden', !tr.textContent.toLowerCase().includes(value)));
  });
  return el;
}

export function table(headers, rows) {
  return h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
    h('thead', {}, h('tr', {}, headers.map((label) => h('th', {}, label)))),
    h('tbody', {}, rows)));
}

/* ---------- Database operations (also used by the sidebar) ---------- */

export function createDatabase(app) {
  structureOptions().then((options) => {
    const name = input('', { placeholder: t('nombre_base') });
    const collation = select(collationOptions(options, t('Predeterminada del servidor')), 'utf8mb4_unicode_ci');
    sqlForm({
      title: t('Nueva base de datos'), op: 'createDatabase',
      fields: h('div', { class: 'struct-form' }, field(t('Nombre'), name), field(t('Colación'), collation)),
      collect: () => ({ name: name.value, collation: collation.value }),
      okLabel: t('Crear base de datos'),
      onDone: async () => {
        toast(t('Base de datos creada'), 'success');
        await app.reloadDatabases();
        app.selectDb(name.value.trim());
      },
    });
  }).catch((error) => toast(error.message, 'error'));
}

export function databaseOptions(app, db, current = '') {
  structureOptions().then((options) => {
    const collation = select(collationOptions(options, t('Elige una colación')), current);
    const tables = checkbox(t('Cambiar también la colación de todas las tablas'));
    const columns = checkbox(t('…y convertir sus columnas de texto (reescribe los datos)'));
    const fields = h('div', { class: 'struct-form' }, field(t('Colación predeterminada'), collation), h('div', { class: 'field-row checks' }, tables.el, columns.el),
      h('div', { class: 'help' }, t('Para copiar o renombrar la base usa phpMyAdmin clásico (Operaciones).')));
    const sync = () => { columns.box.disabled = !tables.box.checked; if (!tables.box.checked) columns.box.checked = false; };
    fields.addEventListener('change', sync);
    sync();
    sqlForm({
      db, title: t('Opciones de {db}', { db }), op: 'alterDatabase', fields,
      collect: () => ({ collation: collation.value, tables: tables.box.checked, columns: columns.box.checked }),
      okLabel: t('Aplicar'),
      onDone: () => { toast(t('Colación actualizada'), 'success'); app.refreshTables(); },
    });
  }).catch((error) => toast(error.message, 'error'));
}

export function dropDatabase(app, db, onDone) {
  sqlConfirm({
    db, op: 'dropDatabase',
    title: t('Eliminar la base de datos {db}', { db }),
    message: t('Se eliminarán {db} con TODAS sus tablas, vistas, rutinas y datos. No se puede deshacer.', { db }),
    danger: true, okLabel: t('Eliminar base de datos'),
    onDone: async () => {
      toast(t('Base de datos eliminada'), 'success');
      if (app.state.db === db) await app.selectDb('');
      await app.reloadDatabases();
      onDone?.();
    },
  });
}

export function classicDatabaseOperations(db) {
  window.open(classicUrl('/database/operations', { db }), '_blank');
}

/* ---------- Server tab ---------- */

export class ServerTab {
  constructor(app, { section = 'databases' } = {}) {
    this.app = app;
    this.type = 'server';
    this.icon = 'server';
    this.title = t('Servidor');
    this.section = SECTIONS[section] ? section : 'databases';
    this.panel = h('div', { class: 'panel' });
    this.build();
  }

  serialize() {
    return { type: 'server', section: this.section };
  }

  build() {
    this.seg = h('div', { class: 'seg' }, Object.entries(SECTIONS).map(([key, [label, iconName]]) =>
      h('button', { type: 'button', 'data-section': key, html: `${icon(iconName)}${label}`, onclick: () => this.setSection(key) })));
    const toolbar = h('div', { class: 'toolbar' }, this.seg,
      h('span', { class: 'flex' }),
      h('button', { type: 'button', class: 'btn btn-ghost', html: `${icon('upload')}${t('Importar')}`, onclick: () => importDialog(this.app) }),
      h('button', { type: 'button', class: 'btn btn-ghost', html: `${icon('download')}${t('Exportar')}`, onclick: () => exportDialog(this.app) }),
      h('button', { type: 'button', class: 'icon-btn', title: t('Recargar'), html: icon('refresh'), onclick: () => this.load() }));
    this.body = h('div', { class: 'server-body structure' });
    this.panel.append(toolbar, this.body);
    this.markSection();
  }

  markSection() {
    this.seg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.section === this.section));
  }

  setSection(section) {
    this.section = section;
    this.markSection();
    this.app.persist();
    this.load();
  }

  onShow() {
    if (!this.loaded) this.load();
  }

  async load() {
    this.loaded = true;
    clearInterval(this.timer);
    const section = this.section;
    this.body.replaceChildren(h('div', { class: 'empty', html: '<span class="spinner"></span>' }));
    if (section === 'users') { await usersSection(this.app, this.body); return; }
    try {
      const data = await api('server', { section });
      if (section !== this.section) return;
      this[section](data);
    } catch (error) {
      this.body.replaceChildren(errorBox(error.message, t('No se pudo cargar')));
    }
  }

  databases(list) {
    const app = this.app;
    const total = list.reduce((sum, d) => sum + (d.size || 0), 0);
    const rows = list.map((d) => h('tr', {},
      h('td', { class: 'name' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); app.selectDb(d.name); } }, h('b', {}, d.name))),
      h('td', { class: 'muted' }, d.collation || ''),
      h('td', { class: 'num' }, fmtNumber(d.tables)),
      h('td', { class: 'num' }, d.rows == null ? '—' : fmtCompact(d.rows)),
      h('td', { class: 'num' }, d.size == null ? '—' : fmtBytes(d.size)),
      h('td', { class: 'row-actions' },
        h('button', { type: 'button', class: 'icon-btn', title: t('Exportar'), html: icon('download'), onclick: () => exportDialog(app, { db: d.name }) }),
        h('button', { type: 'button', class: 'icon-btn', title: t('Importar'), html: icon('upload'), onclick: () => importDialog(app, { db: d.name }) }),
        h('button', { type: 'button', class: 'icon-btn', title: t('Colación'), html: icon('settings'), onclick: () => databaseOptions(app, d.name, d.collation) }),
        h('button', { type: 'button', class: 'icon-btn', title: t('Copiar o renombrar (clásico)'), html: icon('external'), onclick: () => classicDatabaseOperations(d.name) }),
        h('button', { type: 'button', class: 'icon-btn danger-text', title: t('Eliminar'), html: icon('trash'), onclick: () => dropDatabase(app, d.name, () => this.load()) }))));
    this.body.replaceChildren(
      h('div', { class: 'structure-actions' },
        h('button', { type: 'button', class: 'btn btn-primary', html: `${icon('plus')}${t('Nueva base de datos')}`, onclick: () => createDatabase(app) }),
        rowFilter(rows, t('Filtrar bases de datos')),
        h('span', { class: 'flex' }),
        h('span', { class: 'muted' }, t('{n} bases · {size}', { n: list.length, size: fmtBytes(total) }))),
      table([t('Nombre'), t('Colación'), t('Tablas'), t('Filas (aprox.)'), t('Tamaño'), ''], rows));
  }

  processes(data) {
    const hideSleep = checkbox(t('Ocultar conexiones inactivas'), this.hideSleep ?? true);
    const auto = checkbox(t('Actualizar cada {n} s', { n: PROCESS_REFRESH / 1000 }), !!this.autoRefresh);
    const list = data.processes.filter((p) => !(hideSleep.box.checked && p.Command === 'Sleep'));
    const rows = list.map((p) => h('tr', {},
      h('td', { class: 'num' }, p.Id),
      h('td', {}, p.User),
      h('td', { class: 'muted' }, p.Host),
      h('td', {}, p.db || ''),
      h('td', {}, p.Command),
      h('td', { class: 'num' }, duration(p.Time)),
      h('td', { class: 'muted' }, p.State || ''),
      h('td', { class: 'mono comment', title: p.Info || '' }, (p.Info || '').replace(/\s+/g, ' ')),
      h('td', { class: 'row-actions' }, Number(p.Id) === data.self ? h('span', { class: 'muted' }, t('esta consulta')) : h('button', { type: 'button', class: 'btn btn-sm btn-ghost danger-text', onclick: () => sqlConfirm({
        action: 'adminSql', op: 'kill', input: { id: String(p.Id) },
        title: t('Terminar el proceso {id}', { id: p.Id }), message: `${p.User}@${p.Host}${p.Info ? ': ' + p.Info.slice(0, 200) : ''}`,
        danger: true, okLabel: t('Terminar'),
        onDone: () => { toast(t('Proceso terminado'), 'success'); this.load(); },
      }) }, t('Terminar')))));
    hideSleep.box.addEventListener('change', () => { this.hideSleep = hideSleep.box.checked; this.processes(data); });
    auto.box.addEventListener('change', () => { this.autoRefresh = auto.box.checked; this.load(); });
    this.body.replaceChildren(
      h('div', { class: 'structure-actions' }, hideSleep.el, auto.el, h('span', { class: 'flex' }),
        h('span', { class: 'muted' }, t('{total} conexiones · {visible} visibles', { total: data.processes.length, visible: list.length }))),
      table(['Id', t('Usuario'), 'Host', t('Base'), t('Comando'), t('Tiempo'), t('Estado'), t('Consulta'), ''], rows));
    if (this.autoRefresh) {
      this.timer = setInterval(() => {
        if (!this.panel.isConnected) { clearInterval(this.timer); return; }
        if (this.panel.classList.contains('active') && this.section === 'processes' && !document.querySelector('.modal-backdrop')) this.load();
      }, PROCESS_REFRESH);
    }
  }

  status(data) {
    const s = data.status;
    const num = (key) => Number(s[key] || 0);
    const uptime = num('Uptime') || 1;
    const reads = num('Innodb_buffer_pool_read_requests');
    const cards = [
      [t('Servidor'), `${data.version}`, data.comment],
      ['Host', data.host, data.user],
      [t('Activo hace'), duration(uptime), t('desde {date}', { date: new Date(Date.now() - uptime * 1000).toLocaleString(locale) })],
      [t('Conexiones'), fmtNumber(num('Threads_connected')), t('máximo usado {max} · total {total}', { max: fmtNumber(num('Max_used_connections')), total: fmtCompact(num('Connections')) })],
      [t('Consultas'), fmtCompact(num('Questions')), t('{n} por segundo', { n: (num('Questions') / uptime).toFixed(1) })],
      [t('Tráfico'), fmtBytes(num('Bytes_received') + num('Bytes_sent')), t('recibido {received} · enviado {sent}', { received: fmtBytes(num('Bytes_received')), sent: fmtBytes(num('Bytes_sent')) })],
      [t('Consultas lentas'), fmtNumber(num('Slow_queries')), t('conexiones fallidas {n}', { n: fmtNumber(num('Aborted_connects')) })],
      [t('Buffer InnoDB'), reads ? `${(100 - (num('Innodb_buffer_pool_reads') / reads) * 100).toFixed(2)} %` : '—', t('lecturas servidas desde memoria')],
    ];
    const commands = Object.entries(s).filter(([k]) => k.startsWith('Com_') && Number(s[k]) > 0)
      .map(([k, v]) => [k.slice(4).replace(/_/g, ' '), Number(v)]).sort((a, b) => b[1] - a[1]).slice(0, 12);
    const max = commands[0]?.[1] || 1;
    const rows = Object.entries(s).map(([k, v]) => h('tr', {}, h('td', { class: 'mono' }, k), h('td', { class: 'mono' }, v)));
    this.body.replaceChildren(
      h('div', { class: 'status-cards' }, cards.map(([label, value, sub]) => h('div', { class: 'status-card' }, h('span', {}, label), h('b', { title: value }, value), h('small', {}, sub || '')))),
      h('div', { class: 'struct-head' }, h('h3', {}, t('Sentencias más ejecutadas'))),
      h('div', { class: 'bars' }, commands.map(([label, value]) => h('div', { class: 'bar-row' },
        h('span', { class: 'bar-label' }, label),
        h('span', { class: 'bar' }, h('span', { style: `width:${(value / max) * 100}%` })),
        h('span', { class: 'bar-value' }, fmtCompact(value))))),
      h('div', { class: 'struct-head' }, h('h3', {}, t('Variables de estado ({n})', { n: rows.length })), rowFilter(rows, t('Filtrar'))),
      table(['Variable', t('Valor')], rows));
  }

  variables(vars) {
    const rows = Object.entries(vars).map(([name, value]) => h('tr', {},
      h('td', { class: 'mono' }, name),
      h('td', { class: 'mono comment', title: value }, value),
      h('td', { class: 'row-actions' }, h('button', { type: 'button', class: 'icon-btn', title: t('Editar'), html: icon('edit'), onclick: () => this.editVariable(name, value) }))));
    this.body.replaceChildren(
      h('div', { class: 'structure-actions' }, rowFilter(rows, t('Filtrar variables')), h('span', { class: 'flex' }),
        h('span', { class: 'muted' }, t('SET GLOBAL requiere privilegios de administrador y no persiste al reiniciar el servidor.'))),
      table(['Variable', t('Valor'), ''], rows));
  }

  editVariable(name, current) {
    const value = input(current, { class: 'input mono' });
    sqlForm({
      action: 'adminSql', title: t('Editar {name}', { name }), op: 'setVariable',
      fields: h('div', { class: 'struct-form' }, field(t('Valor global'), value, { help: t('Números, ON/OFF y DEFAULT se escriben tal cual; el resto como texto.') })),
      collect: () => ({ name, value: value.value }),
      okLabel: t('Aplicar'),
      onDone: () => { toast(t('Variable actualizada'), 'success'); this.load(); },
    });
  }
}
