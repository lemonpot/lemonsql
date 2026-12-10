// Editor tab for views, triggers, stored procedures, functions and events.

import { api } from './api.js';
import { createEditor } from './editor.js';
import { sqlConfirm, errorBox } from './forms.js';
import { h, icon, esc, toast, copyText, mod } from './util.js';
import { t } from './i18n.js';

export const OBJECT_TYPES = {
  VIEW: { label: t('Vista'), newLabel: t('Nueva vista'), icon: 'view' },
  TRIGGER: { label: t('Disparador'), newLabel: t('Nuevo disparador'), icon: 'zap' },
  PROCEDURE: { label: t('Procedimiento'), newLabel: t('Nuevo procedimiento'), icon: 'routine' },
  FUNCTION: { label: t('Función'), newLabel: t('Nueva función'), icon: 'function' },
  EVENT: { label: t('Evento'), newLabel: t('Nuevo evento'), icon: 'clock' },
};

const q = (name) => '`' + String(name).replace(/`/g, '``') + '`';

function template(type, table) {
  const target = q(table || 'tabla');
  switch (type) {
    case 'VIEW':
      return `CREATE VIEW \`nueva_vista\` AS\nSELECT *\nFROM ${target}`;
    case 'TRIGGER':
      return `CREATE TRIGGER \`${(table || 'tabla').replace(/`/g, '')}_before_insert\`\nBEFORE INSERT ON ${target}\nFOR EACH ROW\nBEGIN\n  -- SET NEW.columna = valor;\nEND`;
    case 'PROCEDURE':
      return 'CREATE PROCEDURE `nuevo_procedimiento`(IN p_id INT)\nBEGIN\n  SELECT p_id;\nEND';
    case 'FUNCTION':
      return 'CREATE FUNCTION `nueva_funcion`(p_valor INT) RETURNS INT\nDETERMINISTIC\nBEGIN\n  RETURN p_valor * 2;\nEND';
    default:
      return 'CREATE EVENT `nuevo_evento`\nON SCHEDULE EVERY 1 DAY STARTS CURRENT_TIMESTAMP\nDO\nBEGIN\n  -- sentencias\nEND';
  }
}

// The editor holds one CREATE statement; DELIMITER lines pasted from a dump are removed.
function cleanSql(sql) {
  const delimiter = sql.match(/^\s*DELIMITER\s+(\S+)\s*$/im);
  let body = sql.replace(/^\s*DELIMITER\s+\S+\s*$/gim, '').trim();
  if (delimiter && delimiter[1] !== ';' && body.endsWith(delimiter[1])) body = body.slice(0, -delimiter[1].length);
  return body.trim().replace(/;\s*$/, '');
}

function objectName(sql) {
  const match = sql.match(/^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:ALGORITHM\s*=\s*\w+\s+)?(?:DEFINER\s*=\s*\S+\s+)?(?:SQL\s+SECURITY\s+\w+\s+)?(?:AGGREGATE\s+)?(?:VIEW|TRIGGER|PROCEDURE|FUNCTION|EVENT)\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:`(?:[^`]|``)+`|[\w$]+)(?:\s*\.\s*(?:`(?:[^`]|``)+`|[\w$]+))?)/i);
  if (!match) return '';
  const parts = match[1].match(/`(?:[^`]|``)+`|[\w$]+/g);
  return parts[parts.length - 1].replace(/^`|`$/g, '').replace(/``/g, '`');
}

export class ObjectTab {
  constructor(app, { db, objectType, name = null, sql = '', table = '' }) {
    this.app = app;
    this.type = 'object';
    this.db = db;
    this.objectType = objectType;
    this.name = name;
    this.info = OBJECT_TYPES[objectType];
    this.icon = this.info.icon;
    this.title = name || this.info.newLabel;
    this.parameters = [];
    this.dirty = !!sql;
    this.panel = h('div', { class: 'panel' });
    this.build(sql || (name ? '' : template(objectType, table)));
    if (name) this.load(!sql);
  }

  serialize() {
    return { type: 'object', db: this.db, objectType: this.objectType, name: this.name, sql: this.dirty ? this.cm.getValue() : '' };
  }

  build(sql) {
    const runnable = this.objectType === 'PROCEDURE' || this.objectType === 'FUNCTION' || this.objectType === 'VIEW';
    this.dropBtn = h('button', { type: 'button', class: 'btn btn-ghost danger-text', html: `${icon('trash')}${t('Eliminar')}`, onclick: () => this.drop() });
    this.runBtn = runnable ? h('button', { type: 'button', class: 'btn', html: `${icon('play')}${this.objectType === 'VIEW' ? t('Ver datos') : t('Ejecutar…')}`, onclick: () => this.run() }) : null;
    this.reloadBtn = h('button', { type: 'button', class: 'icon-btn', title: t('Recargar definición'), html: icon('refresh'), onclick: () => this.load(true) });
    const toolbar = h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'btn btn-primary', title: t('Guardar ({mod}+S o {mod}+Enter)', { mod }), html: `${icon('save')}${t('Guardar')} <kbd>${mod}S</kbd>`, onclick: () => this.save() }),
      this.runBtn,
      h('button', { type: 'button', class: 'btn btn-ghost', html: `${icon('copy')}${t('Copiar SQL')}`, onclick: () => copyText(this.cm.getValue()) }),
      this.dropBtn,
      h('span', { class: 'flex' }),
      h('span', { class: 'muted' }, t('Una sola sentencia CREATE, sin DELIMITER')),
      this.reloadBtn,
      h('span', { class: 'db-chip', html: icon(this.info.icon) + esc(`${this.info.label} · ${this.db}`) }));

    this.errorSlot = h('div', { class: 'object-errors' });
    const editorEl = h('div', { class: 'editor' });
    this.panel.append(toolbar, this.errorSlot, h('div', { class: 'editor-pane object-editor' }, editorEl));
    const { cm } = createEditor(editorEl, {
      value: sql,
      app: this.app,
      onRun: () => this.save(),
      onRunAll: () => this.save(),
      onGenerate: () => {},
      onChange: () => { this.dirty = true; this.app.persist(); },
    });
    this.cm = cm;
    this.updateButtons();
  }

  updateButtons() {
    [this.dropBtn, this.runBtn, this.reloadBtn].forEach((b) => b && b.classList.toggle('hidden', !this.name));
  }

  onShow() {
    setTimeout(() => { this.cm.refresh(); this.cm.focus(); }, 0);
  }

  async load(replaceText) {
    try {
      const data = await api('definition', { db: this.db, type: this.objectType, name: this.name });
      this.parameters = data.parameters;
      if (replaceText) {
        this.cm.setValue(data.sql);
        this.cm.clearHistory();
        this.dirty = false;
        this.app.persist();
      }
    } catch (error) {
      this.errorSlot.replaceChildren(errorBox(error.message, t('No se pudo cargar la definición')));
    }
  }

  async save() {
    if (this.saving) return;
    const sql = cleanSql(this.cm.getValue());
    if (!sql) { toast(t('Escribe la sentencia CREATE.'), 'info'); return; }
    this.saving = true;
    this.errorSlot.replaceChildren();
    try {
      const data = this.name
        ? await api('replaceObject', { db: this.db, type: this.objectType, name: this.name, sql })
        : await api('query', { db: this.db, statements: [sql], confirmed: true });
      const failed = data.results.find((r) => r.error);
      if (failed) {
        this.errorSlot.replaceChildren(errorBox(failed.error));
        if (failed.original) {
          this.errorSlot.append(h('div', { class: 'message-box error', style: 'margin:0 0 12px' },
            h('h4', { html: `${icon('alert')}${t('No se pudo restaurar la definición anterior')}` }),
            h('div', {}, t('El objeto original se eliminó. Copia su definición para recrearlo.')),
            h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', html: `${icon('copy')}${t('Copiar definición original')}`, onclick: () => copyText(failed.original) }))));
        } else if (failed.restored) {
          this.errorSlot.append(h('div', { class: 'muted', style: 'margin:0 0 12px' }, t('No se guardó nada: la definición anterior sigue activa.')));
        }
        return;
      }
      const name = objectName(sql) || this.name;
      if (this.name && name !== this.name && this.objectType === 'VIEW') toast(t('La vista {name} sigue existiendo; elimínala si ya no la necesitas.', { name: this.name }), 'info', 6000);
      toast(t('Guardado: {name}', { name }), 'success');
      this.name = name;
      this.title = name;
      this.updateButtons();
      this.app.renderTabbar();
      this.app.refreshTables();
      this.load(true);
    } catch (error) {
      this.errorSlot.replaceChildren(errorBox(error.message));
    } finally {
      this.saving = false;
    }
  }

  run() {
    if (this.objectType === 'VIEW') { this.app.openTable(this.db, this.name, 'data'); return; }
    const target = `${q(this.db)}.${q(this.name)}`;
    const outs = this.parameters.filter((p) => p.mode === 'OUT' || p.mode === 'INOUT');
    const args = this.parameters.map((p) => (outs.includes(p) ? '@' + p.name : `NULL /* ${p.name} ${p.type} */`)).join(', ');
    const sql = this.objectType === 'FUNCTION'
      ? `SELECT ${target}(${args}) AS resultado;`
      : `CALL ${target}(${args});` + (outs.length ? `\nSELECT ${outs.map((p) => '@' + p.name).join(', ')};` : '');
    this.app.openQuery(sql, t('Ejecutar {name}', { name: this.name }));
  }

  drop() {
    sqlConfirm({
      db: this.db, op: 'dropObject', input: { type: this.objectType, name: this.name },
      title: t('Eliminar {type} {name}', { type: this.info.label.toLowerCase(), name: this.name }), danger: true, okLabel: t('Eliminar'),
      onDone: () => {
        toast(t('Eliminado: {name}', { name: this.name }), 'success');
        this.app.closeTab(this, true);
        this.app.refreshTables();
      },
    });
  }
}
