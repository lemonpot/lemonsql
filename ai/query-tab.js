// Query tab: SQL editor on top, results below.

import { api, aiParams, hasApiKey } from './api.js';
import { createEditor } from './editor.js';
import { Grid } from './grid.js';
import { h, icon, esc, toast, confirmDialog, statementAt, makeResizer, download, copyText, menu, store, fmtRows, timeAgo, mod } from './util.js';

const HISTORY_SIZE = 100;
const SCHEMA_CHANGE = /^\s*(create|drop|alter|rename|truncate)\b/i;

export class QueryTab {
  constructor(app, { title, sql = '' }) {
    this.app = app;
    this.type = 'query';
    this.title = title;
    this.results = [];
    this.panel = h('div', { class: 'panel' });
    this.build(sql);
  }

  build(sql) {
    this.dbChip = h('span', { class: 'db-chip', title: 'Las consultas se ejecutan en esta base de datos' });
    this.aiStatus = h('span', { class: 'ai-status on hidden', html: '<span class="spinner"></span><span>IA escribiendo…</span>' });
    const toolbar = h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'btn btn-primary', title: `Ejecuta la sentencia bajo el cursor o la selección (${mod}+Enter)`, html: `${icon('play')}Ejecutar <kbd>${mod}↵</kbd>`, onclick: () => this.run(false) }),
      h('button', { type: 'button', class: 'btn', title: `Ejecutar todas las sentencias (${mod}+Shift+Enter)`, onclick: () => this.run(true) }, 'Ejecutar todo'),
      h('span', { class: 'sep' }),
      h('button', { type: 'button', class: 'btn btn-ghost', html: `${icon('format')}Formatear`, onclick: () => this.format() }),
      h('button', { type: 'button', class: 'btn btn-ghost', html: `${icon('history')}Historial`, onclick: (e) => this.showHistory(e.currentTarget) }),
      h('span', { class: 'sep' }),
      h('button', { type: 'button', class: 'btn btn-ai', title: 'Describe en lenguaje natural lo que quieres consultar', html: `${icon('sparkles')}Generar con IA <kbd>${mod}K</kbd>`, onclick: () => this.openPrompt() }),
      h('span', { class: 'flex' }),
      this.aiStatus,
      this.dbChip);

    const editorEl = h('div', { class: 'editor' });
    this.editorPane = h('div', { class: 'editor-pane' }, toolbar, editorEl);
    const resizer = h('div', { class: 'resizer resizer-y' });
    this.resultsTabs = h('div', { class: 'results-tabs hidden' });
    this.resultsBody = h('div', { class: 'results-body' });
    this.statusbar = h('div', { class: 'statusbar hidden' });
    this.panel.append(this.editorPane, resizer, h('div', { class: 'results-pane' }, this.resultsTabs, this.resultsBody, this.statusbar));
    makeResizer(resizer, { axis: 'y', target: this.editorPane, min: 90, max: 2000, onEnd: () => this.cm.refresh() });

    const { cm } = createEditor(editorEl, {
      value: sql,
      app: this.app,
      onRun: () => this.run(false),
      onRunAll: () => this.run(true),
      onGenerate: () => this.openPrompt(),
      onChange: () => this.app.persist(),
      onAiStatus: (on) => this.setAiStatus(on, 'IA escribiendo…'),
    });
    this.cm = cm;
    this.showEmpty();
    this.updateDb();
  }

  serialize() {
    return { type: 'query', title: this.title, sql: this.cm.getValue() };
  }

  onShow() {
    this.updateDb();
    setTimeout(() => { this.cm.refresh(); this.cm.focus(); }, 0);
  }

  updateDb() {
    this.dbChip.innerHTML = icon('database') + esc(this.app.state.db || 'Sin base de datos');
  }

  setAiStatus(on, text) {
    this.aiStatus.lastChild.textContent = text;
    this.aiStatus.classList.toggle('hidden', !on);
  }

  setSql(sql) {
    this.cm.setValue(sql);
    this.cm.focus();
    this.cm.setCursor(this.cm.lineCount(), 0);
  }

  async run(all) {
    const cm = this.cm;
    const sql = cm.somethingSelected()
      ? cm.getSelection()
      : all ? cm.getValue() : statementAt(cm.getValue(), cm.indexFromPos(cm.getCursor()));
    if (!sql.trim()) {
      toast('Escribe una consulta para ejecutar.', 'info');
      return;
    }
    await this.execute(sql);
  }

  async execute(sql) {
    if (this.running) return;
    this.setRunning(true);
    try {
      let data = await api('query', { db: this.app.state.db, sql });
      if (data.confirm) {
        this.setRunning(false);
        const ok = await confirmDialog('¿Ejecutar esta consulta?', `${data.confirm}\n\n${sql.slice(0, 600)}`, { okLabel: 'Ejecutar', danger: true });
        if (!ok) return;
        this.setRunning(true);
        data = await api('query', { db: this.app.state.db, sql, confirmed: true });
      }
      addHistory(sql, this.app.state.db);
      this.showResults(data.results);
      if (data.results.some((r) => !r.error && SCHEMA_CHANGE.test(r.sql))) this.app.refreshTables();
    } catch (error) {
      this.showResults([{ sql, error: error.message }]);
    } finally {
      this.setRunning(false);
    }
  }

  setRunning(running) {
    this.running = running;
    this.resultsBody.querySelector('.loading-bar')?.remove();
    if (running) this.resultsBody.prepend(h('div', { class: 'loading-bar' }));
  }

  showEmpty() {
    this.resultsBody.replaceChildren(h('div', { class: 'empty', html: `${icon('play')}<div>Ejecuta una consulta con <kbd>${mod}</kbd> + <kbd>Enter</kbd></div><div class="muted">o escribe un comentario como <code>-- clientes con más compras</code> y deja que la IA complete la consulta</div>` }));
  }

  showResults(results) {
    this.results = results;
    this.resultsTabs.replaceChildren();
    this.resultsTabs.classList.toggle('hidden', results.length < 2);
    results.forEach((result, i) => {
      this.resultsTabs.append(h('button', {
        type: 'button',
        class: result.error ? 'err' : '',
        onclick: () => this.showResult(i),
      }, result.error ? `Error ${i + 1}` : result.columns ? `Resultado ${i + 1}` : `Sentencia ${i + 1}`));
    });
    const preferred = results.findIndex((r) => r.error);
    let index = preferred;
    if (index === -1) {
      index = results.length - 1;
      while (index > 0 && !results[index].columns) index--;
      if (!results[index].columns) index = results.length - 1;
    }
    this.showResult(index);
  }

  showResult(i) {
    const result = this.results[i];
    [...this.resultsTabs.children].forEach((button, j) => button.classList.toggle('active', i === j));
    this.resultsBody.replaceChildren();
    this.statusbar.replaceChildren();
    this.statusbar.classList.remove('hidden');

    if (result.error) {
      const actions = h('div', { class: 'actions' });
      if (hasApiKey()) actions.append(h('button', { type: 'button', class: 'btn btn-ai', html: `${icon('sparkles')}Corregir con IA`, onclick: () => this.generate('Fix the query so it runs without errors.', result.error) }));
      actions.append(h('button', { type: 'button', class: 'btn', html: `${icon('copy')}Copiar error`, onclick: () => copyText(result.error) }));
      this.resultsBody.append(h('div', { class: 'message-box error' },
        h('h4', { html: `${icon('alert')}Error en la consulta` }),
        h('div', {}, result.error),
        h('pre', {}, result.sql),
        actions));
      this.statusbar.append(h('span', { class: 'stat' }, 'La ejecución se detuvo en esta sentencia'));
      return;
    }

    if (!result.columns) {
      this.resultsBody.append(h('div', { class: 'message-box success' },
        h('h4', { html: `${icon('check')}Consulta ejecutada` }),
        h('div', {}, `${fmtRows(result.affected)} afectadas`),
        h('pre', {}, result.sql)));
      this.statusbar.append(h('span', { class: 'stat', html: `${icon('clock')}${result.time} ms` }));
      return;
    }

    const grid = new Grid(this.resultsBody);
    grid.setData({ columns: result.columns, rows: result.rows });
    if (!result.rows.length) {
      grid.el.style.flex = 'none';
      this.resultsBody.append(h('div', { class: 'empty', html: `${icon('rows')}<div>La consulta no devolvió filas</div>` }));
    }

    this.statusbar.append(
      h('span', { class: 'stat', html: `${icon('rows')}${fmtRows(result.rows.length)}${result.truncated ? ' (limitado, agrega LIMIT/OFFSET para ver más)' : ''}` }),
      h('span', { class: 'stat', html: `${icon('clock')}${result.time} ms` }),
      h('span', { class: 'flex' }),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', html: `${icon('download')}CSV`, onclick: () => download(`${this.title}.csv`, grid.toCSV()) }),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', html: `${icon('copy')}JSON`, onclick: () => copyText(JSON.stringify(result.rows.map((_, r) => grid.rowObject(r)), null, 2)) }));
  }

  async format() {
    const cm = this.cm;
    const selection = cm.somethingSelected();
    const sql = selection ? cm.getSelection() : cm.getValue();
    if (!sql.trim()) return;
    try {
      const formatted = (await api('format', { sql })).trim();
      if (selection) cm.replaceSelection(formatted);
      else cm.replaceRange(formatted, { line: 0, ch: 0 }, { line: cm.lastLine() });
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  openPrompt() {
    if (!hasApiKey()) {
      toast('Configura tu API key de Claude para usar la IA.', 'info');
      this.app.openSettings();
      return;
    }
    if (this.prompt) { this.prompt.querySelector('input').focus(); return; }
    const input = h('input', { type: 'text', placeholder: this.cm.getValue().trim() ? 'Describe qué quieres consultar o cómo cambiar la consulta…' : 'Describe qué quieres consultar…', spellcheck: 'false' });
    const close = () => { this.prompt?.remove(); this.prompt = null; this.cm.focus(); };
    const submit = () => {
      const text = input.value.trim();
      if (!text) return;
      close();
      this.generate(text);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit();
      if (e.key === 'Escape') close();
    });
    input.addEventListener('blur', () => setTimeout(() => { if (this.prompt && !this.prompt.contains(document.activeElement)) close(); }, 150));
    this.prompt = h('div', { class: 'ai-prompt' },
      h('span', { html: icon('sparkles') }), input,
      h('button', { type: 'button', class: 'btn btn-ai btn-sm', onclick: submit }, 'Generar'));
    this.editorPane.append(this.prompt);
    input.focus();
  }

  async generate(instruction, error = '') {
    const cm = this.cm;
    const selection = cm.somethingSelected();
    const sql = selection ? cm.getSelection() : cm.getValue();
    this.setAiStatus(true, 'IA generando consulta…');
    try {
      const output = await api('generate', { ...aiParams('chat'), db: this.app.state.db, instruction, sql, error });
      if (!output) throw new Error('La IA no devolvió ninguna consulta.');
      if (selection) cm.replaceSelection(output);
      else cm.replaceRange(output, { line: 0, ch: 0 }, { line: cm.lastLine() });
      cm.focus();
      toast(`Consulta generada · ${mod}+Z para deshacer`, 'success');
    } catch (e) {
      toast(e.message, 'error', 6000);
    } finally {
      this.setAiStatus(false);
    }
  }

  showHistory(anchor) {
    const history = store('history') || [];
    const rect = anchor.getBoundingClientRect();
    if (!history.length) {
      toast('Aún no hay consultas en el historial.', 'info');
      return;
    }
    const el = menu(rect.left, rect.bottom + 4, history.slice(0, 40).map((item) => ({
      label: item.sql.replace(/\s+/g, ' ').slice(0, 70),
      meta: `${item.db ? item.db + ' · ' : ''}${timeAgo(item.ts)}`,
      icon: 'code',
      onClick: () => this.setSql(item.sql),
    })));
    el.classList.add('menu-list');
    el.style.width = '520px';
    el.style.left = Math.max(8, Math.min(rect.left, innerWidth - 528)) + 'px';
  }
}

function addHistory(sql, db) {
  const history = (store('history') || []).filter((item) => item.sql !== sql);
  history.unshift({ sql, db, ts: Date.now() });
  store('history', history.slice(0, HISTORY_SIZE));
}
