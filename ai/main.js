// App shell: sidebar, tabs, views, theme and shortcuts.

import { api, config, settings, hasApiKey, pickModels } from './api.js';
import { QueryTab } from './query-tab.js';
import { TableTab } from './table-tab.js';
import { createTable } from './structure.js';
import { ObjectTab, OBJECT_TYPES } from './objects.js';
import { ServerTab, createDatabase, databaseOptions, dropDatabase, classicDatabaseOperations } from './server.js';
import { SearchTab } from './search.js';
import { OverviewTab } from './overview.js';
import { DesignerTab } from './designer.js';
import { exportDialog, importDialog } from './transfer.js';
import { sqlConfirm } from './forms.js';
import { Chat } from './chat.js';
import { openSettings } from './settings.js';
import { h, icon, esc, hydrateIcons, store, menu, fmtCompact, fmtBytes, makeResizer, toast, copyText, confirmDialog, mod } from './util.js';
import { t, locale, localizePage } from './i18n.js';

const $ = (id) => document.getElementById(id);
const state = { db: store('db') || '', databases: [], tables: [], columns: {}, routines: [], events: [], view: 'data' };
const tabs = [];
let active = null;
let chat = null;
let queryCounter = store('queryCounter') || 0;
let persistTimer = null;

const app = {
  state,
  openQuery,
  openTable,
  openObject,
  closeTab,
  selectDb,
  reloadDatabases: loadDatabases,
  refreshTables,
  renderTabbar,
  persist,
  setView,
  setTheme,
  askAI,
  tabElement: (tab) => $('tabbar').querySelector(`[data-tab="${tabs.indexOf(tab)}"]`),
  openSettings: () => openSettings(app),
};

/* ---------- Theme ---------- */

function setTheme(mode) {
  localStorage.setItem('pmaai.theme', mode);
  applyTheme();
}

function applyTheme() {
  const mode = localStorage.getItem('pmaai.theme') || 'system';
  const dark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('btn-theme').innerHTML = icon(dark ? 'sun' : 'moon');
  $('btn-theme').title = dark ? t('Cambiar a tema claro') : t('Cambiar a tema oscuro');
}

/* ---------- Views ---------- */

function setView(view) {
  state.view = view;
  document.querySelectorAll('#view-switch button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('view-data').classList.toggle('active', view === 'data');
  $('view-chat').classList.toggle('active', view === 'chat');
  if (view === 'chat') {
    if (!chat) chat = new Chat(app, $('view-chat'));
    chat.updateDb();
    chat.focus();
  } else if (active && active.onShow) {
    active.onShow();
  }
}

function askAI(text) {
  setView('chat');
  chat.ask(text);
}

/* ---------- Databases & sidebar ---------- */

async function loadDatabases() {
  try {
    state.databases = await api('databases');
  } catch (error) {
    toast(error.message, 'error', 8000);
    state.databases = [];
  }
  if (!state.databases.includes(state.db)) state.db = '';
  const select = $('db-select');
  select.replaceChildren(h('option', { value: '' }, t('Selecciona una base de datos')),
    ...state.databases.map((db) => h('option', { value: db, selected: db === state.db }, db)));
}

async function selectDb(db) {
  state.db = db;
  store('db', db);
  $('db-select').value = db;
  await refreshTables();
  tabs.forEach((tab) => tab.type === 'query' && tab.updateDb());
  if (chat) chat.updateDb();
}

async function refreshTables() {
  const list = $('table-list');
  if (!state.db) {
    state.tables = [];
    state.columns = {};
    renderTables();
    return;
  }
  if (!state.tables.length) list.innerHTML = '<div class="tl-empty"><span class="spinner"></span></div>';
  try {
    const data = await api('tables', { db: state.db });
    state.tables = data.tables;
    state.columns = Array.isArray(data.columns) ? {} : data.columns;
    state.routines = data.routines;
    state.events = data.events;
  } catch (error) {
    state.tables = [];
    state.routines = [];
    state.events = [];
    toast(error.message, 'error');
  }
  renderTables();
}

function renderTables() {
  const list = $('table-list');
  if (!state.db) {
    list.innerHTML = `<div class="tl-empty">${icon('database')}<p>${t('Selecciona una base de datos para ver sus tablas')}</p></div>`;
    return;
  }
  const query = $('table-search').value.trim().toLowerCase();
  const matches = (o) => !query || o.name.toLowerCase().includes(query);
  const visible = state.tables.filter(matches);
  const activeTable = active && active.type === 'table' && active.db === state.db ? active.table : null;
  const activeObject = active && active.type === 'object' && active.db === state.db ? active.objectType + '.' + active.name : null;
  const item = (tbl) => `<div class="tl-item${tbl.name === activeTable ? ' active' : ''}" data-table="${esc(tbl.name)}" title="${esc(tbl.name)}${tbl.rows != null ? ' · ~' + t('{n} filas', { n: tbl.rows.toLocaleString(locale) }) : ''}${tbl.size ? ' · ' + fmtBytes(tbl.size) : ''}${tbl.comment ? '\n' + esc(tbl.comment) : ''}">${icon(tbl.view ? 'view' : 'table')}<span class="tl-name">${esc(tbl.name)}</span><span class="tl-count">${tbl.view ? '' : fmtCompact(tbl.rows)}</span></div>`;
  const objectItem = (type, o, meta = '') => `<div class="tl-item${type + '.' + o.name === activeObject ? ' active' : ''}" data-object-type="${type}" data-name="${esc(o.name)}" title="${esc(o.name)}${o.comment ? '\n' + esc(o.comment) : ''}">${icon(OBJECT_TYPES[type].icon)}<span class="tl-name">${esc(o.name)}</span><span class="tl-count">${esc(meta)}</span></div>`;
  const collapsed = store('collapsedGroups') || [];
  const group = (label, items, render) => {
    if (!items.length) return '';
    const closed = !query && collapsed.includes(label);
    const overview = label === 'Tablas' ? `<button type="button" class="tl-group-btn" data-overview title="${t('Ver todas las tablas: motor, formato y tamaño')}">${icon('rows')}</button>` : '';
    return `<div class="tl-group${closed ? ' collapsed' : ''}" data-group="${label}" title="${closed ? t('Mostrar') : t('Ocultar')}">${icon('right')}<span class="tl-name">${t(label)}</span>${overview}<span>${items.length}</span></div>`
      + (closed ? '' : items.map(render).join(''));
  };
  const routines = state.routines.filter(matches);
  const html = group('Tablas', visible.filter((t) => !t.view), item)
    + group('Vistas', visible.filter((t) => t.view), item)
    + group('Procedimientos', routines.filter((r) => r.type === 'PROCEDURE'), (r) => objectItem('PROCEDURE', r))
    + group('Funciones', routines.filter((r) => r.type === 'FUNCTION'), (r) => objectItem('FUNCTION', r, r.returns || ''))
    + group('Eventos', state.events.filter(matches), (e) => objectItem('EVENT', e, e.status === 'ENABLED' ? '' : t('inactivo')));
  list.innerHTML = html || `<div class="tl-empty">${query ? t('Sin coincidencias') : t('Esta base de datos no tiene tablas')}</div>`;
}

function objectMenu(e, type, name) {
  const info = OBJECT_TYPES[type];
  menu(e.clientX, e.clientY, [
    { label: t('Abrir {type}', { type: info.label.toLowerCase() }), icon: 'edit', onClick: () => openObject(state.db, type, name) },
    { label: t('Copiar nombre'), icon: 'copy', onClick: () => copyText(name) },
    '-',
    { label: t('Eliminar'), icon: 'trash', danger: true, onClick: () => sqlConfirm({
      db: state.db, op: 'dropObject', input: { type, name },
      title: t('Eliminar {type} {name}', { type: info.label.toLowerCase(), name }), danger: true, okLabel: t('Eliminar'),
      onDone: () => {
        toast(t('Eliminado: {name}', { name }), 'success');
        const tab = tabs.find((t) => t.type === 'object' && t.db === state.db && t.objectType === type && t.name === name);
        if (tab) closeTab(tab, true);
        refreshTables();
      },
    }) },
  ]);
}

function dbMenu(anchor) {
  const rect = anchor.getBoundingClientRect();
  const db = state.db;
  const newDb = { label: t('Nueva base de datos…'), icon: 'plus', onClick: () => createDatabase(app) };
  if (!db) {
    menu(rect.left, rect.bottom + 4, [newDb, { label: t('Administrar bases de datos'), icon: 'server', onClick: () => openServer('databases') }]);
    return;
  }
  menu(rect.left, rect.bottom + 4, [
    { label: t('Nueva tabla…'), icon: 'table', onClick: () => createTable(app, db) },
    ...['VIEW', 'PROCEDURE', 'FUNCTION', 'EVENT'].map((type) => ({ label: OBJECT_TYPES[type].newLabel, icon: OBJECT_TYPES[type].icon, onClick: () => openObject(db, type, null) })),
    '-',
    { label: t('Resumen de tablas y rutinas'), icon: 'rows', onClick: () => openOverview(db) },
    { label: t('Buscar en la base…'), icon: 'search', onClick: () => openSearch(db) },
    { label: t('Diagrama de relaciones'), icon: 'diagram', onClick: () => openDesigner(db) },
    '-',
    { label: t('Exportar…'), icon: 'download', onClick: () => exportDialog(app, { db }) },
    { label: t('Importar…'), icon: 'upload', onClick: () => importDialog(app, { db }) },
    '-',
    { label: t('Colación…'), icon: 'settings', onClick: () => databaseOptions(app, db) },
    { label: t('Copiar o renombrar (clásico)'), icon: 'external', onClick: () => classicDatabaseOperations(db) },
    { label: t('Eliminar {db}…', { db }), icon: 'trash', danger: true, onClick: () => dropDatabase(app, db) },
    '-',
    newDb,
  ]);
}

function serverMenu(anchor) {
  const rect = anchor.getBoundingClientRect();
  menu(rect.left, rect.bottom + 4, [
    { label: t('Bases de datos'), icon: 'database', onClick: () => openServer('databases') },
    { label: t('Usuarios y privilegios'), icon: 'users', onClick: () => openServer('users') },
    { label: t('Procesos'), icon: 'activity', onClick: () => openServer('processes') },
    { label: t('Estado'), icon: 'chart', onClick: () => openServer('status') },
    { label: t('Variables'), icon: 'sliders', onClick: () => openServer('variables') },
    '-',
    { label: t('Exportar servidor…'), icon: 'download', onClick: () => exportDialog(app) },
    { label: t('Importar…'), icon: 'upload', onClick: () => importDialog(app) },
  ]);
}

function tableMenu(e, table) {
  const classic = (route) => config.classicUrl.replace('route=/', 'route=' + route) + '&db=' + encodeURIComponent(state.db) + '&table=' + encodeURIComponent(table);
  menu(e.clientX, e.clientY, [
    { label: t('Abrir datos'), icon: 'table', onClick: () => openTable(state.db, table, 'data') },
    { label: t('Ver estructura'), icon: 'columns', onClick: () => openTable(state.db, table, 'structure') },
    { label: t('SELECT en nueva consulta'), icon: 'code', onClick: () => openQuery(`SELECT *\nFROM \`${table}\`\nLIMIT 100;`) },
    { label: t('Preguntar a la IA sobre esta tabla'), icon: 'sparkles', onClick: () => askAI(t('Analiza la tabla `{table}`: qué contiene, columnas importantes, relaciones y un resumen de sus datos.', { table })) },
    '-',
    { label: t('Copiar nombre'), icon: 'copy', onClick: () => copyText(table) },
    { label: t('Exportar…'), icon: 'download', onClick: () => exportDialog(app, { db: state.db, table }) },
    state.tables.find((t) => t.name === table)?.view ? null : { label: t('Importar…'), icon: 'upload', onClick: () => importDialog(app, { db: state.db, table }) },
    { label: t('Abrir en phpMyAdmin clásico'), icon: 'external', onClick: () => window.open(classic('/sql'), '_blank') },
  ]);
}

/* ---------- Tabs ---------- */

function addTab(tab, activate = true) {
  tabs.push(tab);
  $('tab-panels').append(tab.panel);
  if (activate) activateTab(tab);
  else renderTabbar();
}

function activateTab(tab) {
  active = tab;
  $('tab-panels').querySelector('.welcome')?.remove();
  tabs.forEach((t) => t.panel.classList.toggle('active', t === tab));
  renderTabbar();
  renderTables();
  if (state.view === 'data' && tab.onShow) tab.onShow();
  persist();
}

function hasUnsavedChanges(tab) {
  return (tab.type === 'table' && tab.grid.changeCount() > 0) || (tab.type === 'object' && tab.dirty);
}

async function closeTab(tab, force = false) {
  if (!tabs.includes(tab)) return;
  if (!force && hasUnsavedChanges(tab)
    && !(await confirmDialog(t('Cambios sin guardar'), t('{title} tiene cambios sin guardar. ¿Cerrar de todos modos?', { title: tab.title }), { okLabel: t('Cerrar'), danger: true }))) return;
  const index = tabs.indexOf(tab);
  tabs.splice(index, 1);
  tab.panel.remove();
  if (active === tab) {
    active = null;
    const next = tabs[Math.min(index, tabs.length - 1)];
    if (next) activateTab(next);
    else showWelcome();
  }
  renderTabbar();
  renderTables();
  persist();
}

function renderTabbar() {
  const bar = $('tabbar');
  bar.replaceChildren(...tabs.map((tab, i) => {
    const el = h('div', {
      class: 'tab' + (tab === active ? ' active' : '') + (tab.type === 'table' && tab.grid.changeCount() ? ' dirty' : ''),
      'data-tab': i,
      title: tab.type === 'table' ? `${tab.db}.${tab.table}` : tab.type === 'object' ? `${tab.db}.${tab.title}` : tab.title,
      html: icon(tab.icon || (tab.type === 'table' ? 'table' : 'code')) + `<span class="tab-title">${esc(tab.title)}</span>`,
    });
    el.append(h('button', { type: 'button', class: 'tab-close', title: t('Cerrar'), html: icon('x'), onclick: (e) => { e.stopPropagation(); closeTab(tab); } }));
    el.addEventListener('mousedown', (e) => {
      if (e.button === 1) { e.preventDefault(); closeTab(tab); }
      if (e.button === 0 && !e.target.closest('.tab-close')) activateTab(tab);
    });
    return el;
  }), h('button', { type: 'button', class: 'icon-btn tab-add', title: t('Nueva consulta'), html: icon('plus'), onclick: () => openQuery() }));
}

function showWelcome() {
  $('tab-panels').append(h('div', { class: 'welcome' }, h('div', { class: 'welcome-inner' },
    h('span', { class: 'brand-logo' }),
    h('h1', {}, 'LemonSQL'),
    h('p', {}, t('Elige una tabla a la izquierda, escribe una consulta o conversa con tus datos.')),
    h('div', { class: 'welcome-actions' },
      h('button', { type: 'button', class: 'btn btn-primary', html: `${icon('code')}${t('Nueva consulta')}`, onclick: () => openQuery() }),
      h('button', { type: 'button', class: 'btn btn-ai', html: `${icon('sparkles')}${t('Chat con IA')}`, onclick: () => setView('chat') })),
    h('div', { class: 'shortcuts', html: [
      [t('Ejecutar sentencia'), `${mod} ↵`], [t('Ejecutar todo'), `${mod} ⇧ ↵`], [t('Generar SQL con IA'), `${mod} K`],
      [t('Aceptar sugerencia IA'), 'Tab'], [t('Guardar cambios de tabla'), `${mod} S`], [t('Buscar tabla'), `${mod} P`], [t('Buscar en la base'), `${mod} ⇧ F`], [t('Alternar chat'), `${mod} I`],
    ].map(([label, key]) => `<span>${label}</span><span><kbd>${key}</kbd></span>`).join('') }))));
}

function openQuery(sql = '', title) {
  setView('data');
  queryCounter++;
  store('queryCounter', queryCounter);
  addTab(new QueryTab(app, { title: title || t('Consulta {n}', { n: queryCounter }), sql }));
}

function openTable(db, table, mode = 'data') {
  setView('data');
  const existing = tabs.find((t) => t.type === 'table' && t.db === db && t.table === table);
  if (existing) {
    activateTab(existing);
    if (existing.mode !== mode) existing.setMode(mode);
    return;
  }
  addTab(new TableTab(app, { db, table, mode }));
}

// Activates the open tab matching `match`, or adds the one built by `create`.
function openSingle(match, create) {
  setView('data');
  const existing = tabs.find(match);
  if (existing) activateTab(existing);
  else addTab(create());
  return existing || active;
}

function openObject(db, objectType, name, { table = '' } = {}) {
  if (!db) { toast(t('Selecciona primero una base de datos'), 'error'); return; }
  if (!name) { setView('data'); addTab(new ObjectTab(app, { db, objectType, table })); return; }
  openSingle((t) => t.type === 'object' && t.db === db && t.objectType === objectType && t.name === name,
    () => new ObjectTab(app, { db, objectType, name }));
}

function openServer(section) {
  const tab = openSingle((t) => t.type === 'server', () => new ServerTab(app, { section }));
  if (tab.section !== section) tab.setSection(section);
}

function openSearch(db) {
  openSingle((t) => t.type === 'search' && t.db === db, () => new SearchTab(app, { db }));
}

function openDesigner(db) {
  openSingle((t) => t.type === 'designer' && t.db === db, () => new DesignerTab(app, { db }));
}

function openOverview(db) {
  openSingle((t) => t.type === 'overview' && t.db === db, () => new OverviewTab(app, { db }));
}

function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    store('tabs', { tabs: tabs.map((t) => t.serialize()), active: tabs.indexOf(active) });
  }, 300);
}

function restoreTabs() {
  const saved = store('tabs');
  if (!saved || !Array.isArray(saved.tabs)) return;
  const restorers = {
    query: (item) => new QueryTab(app, item),
    server: (item) => new ServerTab(app, item),
    table: (item) => state.databases.includes(item.db) && new TableTab(app, item),
    object: (item) => state.databases.includes(item.db) && OBJECT_TYPES[item.objectType] && (item.name || item.sql) && new ObjectTab(app, item),
    search: (item) => state.databases.includes(item.db) && new SearchTab(app, item),
    designer: (item) => state.databases.includes(item.db) && new DesignerTab(app, item),
    overview: (item) => state.databases.includes(item.db) && new OverviewTab(app, item),
  };
  for (const item of saved.tabs) {
    const tab = restorers[item.type]?.(item);
    if (tab) addTab(tab, false);
  }
  const target = tabs[saved.active] || tabs[0];
  if (target) activateTab(target);
}

/* ---------- Boot ---------- */

function bindEvents() {
  $('btn-theme').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  $('btn-settings').addEventListener('click', () => app.openSettings());
  $('btn-new-query').addEventListener('click', () => openQuery());
  $('btn-new-table').addEventListener('click', () => {
    if (state.db) createTable(app, state.db);
    else toast(t('Selecciona primero una base de datos'), 'error');
  });
  $('btn-db-menu').addEventListener('click', (e) => dbMenu(e.currentTarget));
  $('btn-server').addEventListener('click', (e) => serverMenu(e.currentTarget));
  $('db-select').addEventListener('change', (e) => selectDb(e.target.value));
  $('table-search').addEventListener('input', renderTables);
  $('table-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = $('table-list').querySelector('.tl-item');
      if (first) openTable(state.db, first.dataset.table);
    }
    if (e.key === 'Escape') { e.target.value = ''; renderTables(); }
  });
  document.querySelectorAll('#view-switch button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

  const list = $('table-list');
  list.addEventListener('click', (e) => {
    if (e.target.closest('[data-overview]')) { openOverview(state.db); return; }
    const group = e.target.closest('.tl-group');
    if (group) {
      const collapsed = store('collapsedGroups') || [];
      const label = group.dataset.group;
      store('collapsedGroups', collapsed.includes(label) ? collapsed.filter((g) => g !== label) : [...collapsed, label]);
      renderTables();
      return;
    }
    const el = e.target.closest('.tl-item');
    if (!el) return;
    if (el.dataset.objectType) openObject(state.db, el.dataset.objectType, el.dataset.name);
    else openTable(state.db, el.dataset.table);
  });
  list.addEventListener('contextmenu', (e) => {
    const el = e.target.closest('.tl-item');
    if (!el) return;
    e.preventDefault();
    if (el.dataset.objectType) objectMenu(e, el.dataset.objectType, el.dataset.name);
    else tableMenu(e, el.dataset.table);
  });

  const sidebar = $('sidebar');
  const width = store('sidebarWidth');
  if (width) sidebar.style.width = width + 'px';
  makeResizer($('sidebar-resizer'), { axis: 'x', target: sidebar, min: 180, max: 520, onEnd: (w) => store('sidebarWidth', w) });

  document.addEventListener('keydown', (e) => {
    const modKey = e.metaKey || e.ctrlKey;
    if (!modKey) return;
    const key = e.key.toLowerCase();
    if (key === 'p') { e.preventDefault(); $('table-search').focus(); $('table-search').select(); }
    if (key === 'f' && e.shiftKey && state.db) { e.preventDefault(); openSearch(state.db); }
    if (key === 'i') { e.preventDefault(); setView(state.view === 'chat' ? 'data' : 'chat'); }
    if (key === 's') {
      e.preventDefault();
      if (active && active.save && state.view === 'data') active.save();
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (tabs.some(hasUnsavedChanges)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

async function boot() {
  localizePage(document.body);
  hydrateIcons();
  applyTheme();
  bindEvents();
  await loadDatabases();
  await refreshTables();
  restoreTabs();
  if (!tabs.length) {
    renderTabbar();
    showWelcome();
  }
  if (hasApiKey() && !settings.chatModel) {
    api('models').then((models) => {
      store('models', models);
      pickModels(models);
    }).catch(() => {});
  }
}

boot();
