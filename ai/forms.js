// Shared dialogs and form helpers. phpMyAdmin builds the SQL on the server, the user
// reviews it and it runs with their MySQL privileges.

import { api } from './api.js';
import { Grid } from './grid.js';
import { h, icon, toast, modal, highlightSql, copyText } from './util.js';
import { t } from './i18n.js';

const TYPE_GROUPS = { Numeric: t('Numéricos'), 'Date and time': t('Fecha y hora'), String: t('Texto'), Spatial: t('Espaciales') };

let optionsPromise = null;
export function structureOptions() {
  if (!optionsPromise) optionsPromise = api('structureOptions').catch((error) => { optionsPromise = null; throw error; });
  return optionsPromise;
}

/* ---------- SQL review & execution ---------- */

async function buildSql(action, db, table, op, input) {
  return (await api(action, { db, table, op, input })).statements;
}

export function errorBox(message, title = t('Error de MySQL')) {
  return h('div', { class: 'message-box error', style: 'margin:0 0 12px' }, h('h4', { html: `${icon('alert')}${title}` }), h('div', {}, message));
}

// Runs the statements whole and in order; returns the results, or null after showing the error.
export async function runSql(db, statements, errorSlot) {
  try {
    const data = await api('query', { db, statements, confirmed: true });
    const failed = data.results.find((r) => r.error);
    if (failed) {
      errorSlot.replaceChildren(errorBox(failed.error));
      return null;
    }
    return data.results;
  } catch (error) {
    errorSlot.replaceChildren(errorBox(error.message));
    return null;
  }
}

export function sqlText(statements) {
  return statements.join(';\n') + ';';
}

// Form dialog with a live preview of the SQL that will run.
export function sqlForm({ action = 'structureSql', db = '', table = '', title, op, fields, collect, okLabel = t('Guardar'), width = 640, onDone }) {
  const preview = h('pre', { class: 'code sql-preview pending' }, t('Generando SQL…'));
  const errorSlot = h('div');
  let timer = null;
  let seq = 0;
  let busy = false;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const n = ++seq;
      try {
        const statements = await buildSql(action, db, table, op, collect());
        if (n !== seq) return;
        preview.classList.remove('pending');
        preview.innerHTML = highlightSql(sqlText(statements));
      } catch (error) {
        if (n !== seq) return;
        preview.classList.add('pending');
        preview.textContent = error.message;
      }
    }, 200);
  };
  fields.addEventListener('input', refresh);
  fields.addEventListener('change', refresh);
  fields.addEventListener('click', (e) => { if (e.target.closest('button')) refresh(); });

  const dlg = modal({
    title,
    width,
    body: h('div', {}, fields, errorSlot, h('div', { class: 'sql-label' }, t('SQL que se ejecutará')), preview),
    actions: [
      { label: t('Cancelar') },
      {
        label: okLabel,
        kind: 'primary',
        onClick: async (close) => {
          if (busy) return;
          busy = true;
          clearTimeout(timer);
          errorSlot.replaceChildren();
          try {
            const statements = await buildSql(action, db, table, op, collect());
            const results = await runSql(db, statements, errorSlot);
            if (results) { close(); onDone?.(results); }
          } catch (error) {
            errorSlot.replaceChildren(errorBox(error.message));
          } finally {
            busy = false;
          }
        },
      },
    ],
  });
  refresh();
  dlg.box.querySelector('input:not([type=checkbox]), select')?.focus();
  return dlg;
}

// Shows the SQL of a one-click operation and runs it after confirmation.
// Pass `statements` to review SQL built on the client instead of asking the server.
export async function sqlConfirm({ action = 'structureSql', db = '', table = '', op, input = {}, statements, title, message, danger = false, okLabel = t('Ejecutar'), onDone }) {
  if (!statements) {
    try {
      statements = await buildSql(action, db, table, op, input);
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
  }
  const errorSlot = h('div');
  let busy = false;
  modal({
    title,
    width: 640,
    body: h('div', {},
      message ? h('p', { class: danger ? 'danger-text' : '', style: 'margin:0 0 12px' }, message) : null,
      errorSlot,
      h('pre', { class: 'code', html: highlightSql(sqlText(statements)) })),
    actions: [
      { label: t('Copiar SQL'), onClick: () => copyText(sqlText(statements)) },
      { label: t('Cancelar') },
      {
        label: okLabel,
        kind: danger ? 'danger' : 'primary',
        onClick: async (close) => {
          if (busy) return;
          busy = true;
          const results = await runSql(db, statements, errorSlot);
          busy = false;
          if (results) { close(); onDone?.(results); }
        },
      },
    ],
  });
}

// Read-only result set (e.g. CHECK TABLE output) in a dialog.
export function resultModal(title, result) {
  const body = h('div', { class: 'results-body', style: 'height:auto;max-height:50vh' });
  modal({ title, width: 760, body, actions: [{ label: t('Cerrar'), kind: 'primary' }] });
  new Grid(body).setData({ columns: result.columns, rows: result.rows });
}

/* ---------- Small form helpers ---------- */

export function field(label, control, { help, cls = '' } = {}) {
  return h('div', { class: 'field ' + cls }, h('label', {}, label), control, help ? h('div', { class: 'help' }, help) : null);
}

export function input(value = '', attrs = {}) {
  const el = h('input', { class: 'input', type: 'text', spellcheck: 'false', autocomplete: 'off', ...attrs });
  el.value = value ?? '';
  return el;
}

export function select(options, value = '', attrs = {}) {
  const el = h('select', { class: 'input', ...attrs });
  for (const option of options) {
    if (option.group) {
      el.append(h('optgroup', { label: option.group }, option.options.map((o) => h('option', { value: o.value }, o.label))));
    } else {
      el.append(h('option', { value: option.value }, option.label));
    }
  }
  el.value = value ?? '';
  if (el.value !== (value ?? '') && value) {
    el.prepend(h('option', { value }, value));
    el.value = value;
  }
  return el;
}

export function opts(list, labels = {}) {
  return list.map((v) => ({ value: v, label: labels[v] ?? (v === '' ? '—' : v) }));
}

export function checkbox(label, checked = false) {
  const box = h('input', { type: 'checkbox' });
  box.checked = !!checked;
  return { box, el: h('label', { class: 'check' }, box, h('span', {}, label)) };
}

// Scrollable list of checkboxes with "all / none"; read() returns the checked values.
export function checkList(values, checked = values) {
  const boxes = values.map((value) => {
    const item = checkbox(value, checked.includes(value));
    item.box.value = value;
    return item;
  });
  const setAll = (on) => { boxes.forEach((b) => { b.box.checked = on; }); wrap.dispatchEvent(new Event('change', { bubbles: true })); };
  const wrap = h('div', { class: 'check-list' },
    h('div', { class: 'check-list-head' },
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => setAll(true) }, t('Todas')),
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => setAll(false) }, t('Ninguna'))),
    h('div', { class: 'check-list-items' }, boxes.map((b) => b.el)));
  wrap.read = () => boxes.filter((b) => b.box.checked).map((b) => b.box.value);
  return wrap;
}

export function collationOptions(options, emptyLabel) {
  return [{ value: '', label: emptyLabel },
    ...Object.entries(options.collations).map(([charset, list]) => ({ group: charset, options: list.map((c) => ({ value: c, label: c })) }))];
}

export function typeOptions(options) {
  const top = [];
  const groups = [];
  for (const [key, value] of Object.entries(options.types)) {
    if (Array.isArray(value)) {
      groups.push({ group: TYPE_GROUPS[key] || key, options: value.filter((t) => t !== '-').map((t) => ({ value: t, label: t })) });
    } else {
      top.push({ value, label: value });
    }
  }
  return [{ group: t('Más usados'), options: top }, ...groups];
}

export function engineOptions(options, emptyLabel) {
  return [{ value: '', label: emptyLabel }, ...options.engines.map((e) => ({ value: e.name, label: e.name + (e.default ? ` (${t('predeterminado')})` : '') }))];
}

// Rows of "column [+ extra control]" with add/remove buttons.
export function columnList(columnNames, rows, extra, addLabel) {
  const list = h('div', { class: 'col-list' });
  const addRow = (row = {}) => {
    const name = select(opts(['', ...columnNames], { '': t('Elige columna…') }), row.name || '');
    const controls = extra ? extra(row) : {};
    const el = h('div', { class: 'col-list-row' }, name, ...Object.values(controls).map((c) => c.el || c),
      h('button', { type: 'button', class: 'icon-btn', title: t('Quitar'), html: icon('x'), onclick: () => { el.remove(); list.dispatchEvent(new Event('change', { bubbles: true })); } }));
    el.read = () => ({ name: name.value, ...Object.fromEntries(Object.entries(controls).map(([k, c]) => [k, (c.box || c).value])) });
    el.controls = controls;
    list.append(el);
    return el;
  };
  (rows.length ? rows : [{}]).forEach(addRow);
  const wrap = h('div', {}, list, h('button', { type: 'button', class: 'btn btn-sm btn-ghost', html: `${icon('plus')}${addLabel}`, onclick: () => addRow() }));
  wrap.read = () => [...list.children].map((r) => r.read()).filter((r) => r.name);
  wrap.list = list;
  return wrap;
}
