// Users and privileges (phpMyAdmin's "User accounts"), shown inside the server tab.

import { api } from './api.js';
import { sqlForm, sqlConfirm, field, input, select, opts, checkbox, errorBox } from './forms.js';
import { h, icon, toast, modal } from './util.js';

const SCOPES = { g: 'Global (todas las bases)', d: 'Una base de datos', t: 'Una tabla' };

function randomPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789-_.!';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => chars[b % chars.length]).join('');
}

function passwordField(value = '') {
  const password = input(value, { placeholder: 'Contraseña' });
  const row = h('div', { class: 'field-row' }, password,
    h('button', { type: 'button', class: 'btn btn-sm', title: 'Generar una contraseña segura', onclick: () => { password.value = randomPassword(); password.dispatchEvent(new Event('input', { bubbles: true })); } }, 'Generar'));
  return { password, row };
}

// Grouped privilege checkboxes for one scope ("g", "d" or "t"), plus ALL PRIVILEGES and GRANT OPTION.
function privilegeChecks(groups, scope) {
  const all = checkbox('Todos los privilegios (ALL PRIVILEGES)');
  const grantOption = checkbox('Puede otorgar sus privilegios a otros (WITH GRANT OPTION)');
  const boxes = [];
  const el = h('div', { class: 'priv-groups' },
    h('div', { class: 'field-row checks' }, all.el, grantOption.el),
    h('div', { class: 'priv-grid' }, Object.entries(groups).map(([group, list]) => {
      const items = list.filter((p) => p.scopes.includes(scope));
      if (!items.length) return null;
      return h('div', {}, h('div', { class: 'priv-group-title' }, group), items.map((p) => {
        const item = checkbox(p.name);
        item.box.value = p.name;
        boxes.push(item.box);
        return item.el;
      }));
    })));
  all.box.addEventListener('change', () => boxes.forEach((b) => { b.disabled = all.box.checked; }));
  return {
    el,
    read: () => (all.box.checked ? ['ALL PRIVILEGES'] : boxes.filter((b) => b.checked).map((b) => b.value)),
    grantOption: () => grantOption.box.checked,
  };
}

export async function usersSection(app, body) {
  let data;
  try {
    data = await api('server', { section: 'users' });
  } catch (error) {
    body.replaceChildren(errorBox(error.message, 'No se pudieron cargar los usuarios'));
    return;
  }
  const reload = () => usersSection(app, body);
  const filter = input('', { placeholder: 'Filtrar usuarios', type: 'search' });
  const rows = data.users.map((u) => {
    const tr = h('tr', {},
      h('td', { class: 'name' }, h('b', {}, u.user || '(anónimo)'), `${u.user}@${u.host}` === data.current ? h('span', { class: 'key-badge primary', title: 'Tu usuario' }, 'TÚ') : null),
      h('td', { class: 'mono' }, u.host),
      h('td', {}, u.privileges),
      h('td', {}, u.grantOption ? 'Sí' : 'No'),
      h('td', { class: 'muted' }, u.plugin),
      h('td', { class: 'row-actions' },
        h('button', { type: 'button', class: 'btn btn-sm', html: `${icon('key')}Privilegios`, onclick: () => privilegesDialog(app, data.privileges, u) }),
        h('button', { type: 'button', class: 'icon-btn', title: 'Cambiar contraseña', html: icon('edit'), onclick: () => changePassword(u) }),
        h('button', { type: 'button', class: 'icon-btn danger-text', title: 'Eliminar usuario', html: icon('trash'), onclick: () => sqlConfirm({
          action: 'adminSql', op: 'dropUser', input: { user: u.user, host: u.host },
          title: `Eliminar ${u.user}@${u.host}`,
          message: `${u.user}@${u.host}` === data.current ? 'Es tu propio usuario: perderás el acceso.' : 'La cuenta y todos sus privilegios se eliminarán.',
          danger: true, okLabel: 'Eliminar usuario',
          onDone: () => { toast('Usuario eliminado', 'success'); reload(); },
        }) })));
    tr.search = `${u.user}@${u.host}`.toLowerCase();
    return tr;
  });
  filter.addEventListener('input', () => rows.forEach((tr) => tr.classList.toggle('hidden', !tr.search.includes(filter.value.toLowerCase()))));

  body.replaceChildren(
    h('div', { class: 'structure-actions' },
      h('button', { type: 'button', class: 'btn btn-primary', html: `${icon('plus')}Nuevo usuario`, onclick: () => createUser(app, data.privileges, reload) }),
      filter,
      h('span', { class: 'flex' }),
      h('span', { class: 'muted' }, `${data.users.length} cuentas`)),
    h('div', { class: 'struct-table-wrap' }, h('table', { class: 'struct-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Usuario'), h('th', {}, 'Host'), h('th', {}, 'Privilegios globales'), h('th', {}, 'GRANT'), h('th', {}, 'Autenticación'), h('th', {}))),
      h('tbody', {}, rows))));
}

function createUser(app, groups, reload) {
  const user = input('', { placeholder: 'nombre_usuario' });
  const host = input('%', { list: 'pmaai-hosts', class: 'input mono' });
  const { password, row } = passwordField();
  const createDb = checkbox('Crear una base de datos con el mismo nombre y darle todos los privilegios');
  const privileges = privilegeChecks(groups, 'g');
  const fields = h('div', { class: 'struct-form' },
    h('datalist', { id: 'pmaai-hosts' }, ['%', 'localhost', '127.0.0.1'].map((v) => h('option', { value: v }))),
    h('div', { class: 'field-grid' }, field('Usuario', user), field('Host', host, { help: '% = cualquier host' })),
    field('Contraseña', row),
    h('div', { class: 'field-row checks' }, createDb.el),
    field('Privilegios globales (opcional)', privileges.el, { help: 'Normalmente se dan privilegios por base de datos después de crear el usuario.' }));
  sqlForm({
    action: 'adminSql', title: 'Nuevo usuario', op: 'createUser', fields, width: 760,
    collect: () => ({ user: user.value, host: host.value, password: password.value, privileges: privileges.read(), grantOption: privileges.grantOption(), createDatabase: createDb.box.checked }),
    okLabel: 'Crear usuario',
    onDone: () => {
      toast('Usuario creado', 'success');
      reload();
      if (createDb.box.checked) app.reloadDatabases();
    },
  });
}

function changePassword(u) {
  const { password, row } = passwordField();
  sqlForm({
    action: 'adminSql', title: `Contraseña de ${u.user}@${u.host}`, op: 'setPassword',
    fields: h('div', { class: 'struct-form' }, field('Nueva contraseña', row, { help: 'Vacía = sin contraseña.' })),
    collect: () => ({ user: u.user, host: u.host, password: password.value }),
    okLabel: 'Cambiar contraseña',
    onDone: () => toast('Contraseña cambiada', 'success'),
  });
}

function privilegesDialog(app, groups, u) {
  const account = { user: u.user, host: u.host };
  const grantsBox = h('div', { class: 'grants' });
  const loadGrants = async () => {
    grantsBox.replaceChildren(h('div', { class: 'muted', html: '<span class="spinner"></span>' }));
    try {
      const grants = await api('server', { section: 'grants', ...account });
      grantsBox.replaceChildren(...grants.map((grant) => h('div', { class: 'grant-row' },
        h('code', {}, grant),
        /^GRANT USAGE ON \*\.\* TO /i.test(grant) && !/WITH GRANT OPTION/i.test(grant) ? h('span', { class: 'muted' }, 'solo conexión') : h('button', { type: 'button', class: 'btn btn-sm btn-ghost danger-text', onclick: () => sqlConfirm({
          action: 'adminSql', op: 'revokeGrant', input: { ...account, grant },
          title: 'Revocar privilegios', danger: true, okLabel: 'Revocar',
          onDone: () => { toast('Privilegios revocados', 'success'); loadGrants(); },
        }) }, 'Revocar'))));
    } catch (error) {
      grantsBox.replaceChildren(errorBox(error.message));
    }
  };

  const scope = select(Object.entries(SCOPES).map(([value, label]) => ({ value, label })), 'd');
  const db = select(opts(app.state.databases), app.state.db || app.state.databases[0] || '');
  const table = select([], '');
  const privilegesSlot = h('div');
  let privileges = null;
  const sync = () => {
    db.closest('.field').classList.toggle('hidden', scope.value === 'g');
    table.closest('.field').classList.toggle('hidden', scope.value !== 't');
    privileges = privilegeChecks(groups, scope.value);
    privilegesSlot.replaceChildren(privileges.el);
  };
  const loadTables = async () => {
    try {
      const data = await api('tables', { db: db.value });
      table.replaceChildren(...data.tables.map((t) => h('option', { value: t.name }, t.name)));
    } catch (error) {
      toast(error.message, 'error');
    }
  };
  scope.addEventListener('change', () => { sync(); if (scope.value === 't') loadTables(); });
  db.addEventListener('change', () => { if (scope.value === 't') loadTables(); });

  const grantForm = h('div', { class: 'struct-form' },
    h('div', { class: 'field-grid' }, field('Nivel', scope), field('Base de datos', db)),
    field('Tabla', table),
    privilegesSlot,
    h('button', { type: 'button', class: 'btn btn-primary', html: `${icon('key')}Otorgar…`, onclick: () => sqlConfirm({
      action: 'adminSql', op: 'grant',
      input: { ...account, db: scope.value === 'g' ? '' : db.value, table: scope.value === 't' ? table.value : '', privileges: privileges.read(), grantOption: privileges.grantOption() },
      title: 'Otorgar privilegios', okLabel: 'Otorgar',
      onDone: () => { toast('Privilegios otorgados', 'success'); loadGrants(); },
    }) }));

  modal({
    title: `Privilegios de ${u.user}@${u.host}`,
    width: 820,
    body: h('div', {},
      h('div', { class: 'struct-head' }, h('h3', {}, 'Privilegios actuales')),
      grantsBox,
      h('div', { class: 'struct-head' }, h('h3', {}, 'Agregar privilegios')),
      grantForm),
    actions: [{ label: 'Cerrar', kind: 'primary' }],
  });
  sync();
  loadGrants();
}
