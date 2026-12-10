// SQL editor (CodeMirror 5) with schema hints and AI inline completions ("copilot").

import { api, aiParams, settings, hasApiKey } from './api.js';
import { h, icon } from './util.js';
import { t } from './i18n.js';

const COPILOT_DELAY = 650;

/**
 * @param {HTMLElement} parent
 * @param {{value: string, app: object, onRun: Function, onRunAll: Function, onGenerate: Function, onChange: Function, onAiStatus: Function}} options
 */
export function createEditor(parent, options) {
  const { app } = options;
  const cm = CodeMirror(parent, {
    value: options.value || '',
    mode: 'text/x-mysql',
    lineNumbers: true,
    indentUnit: 2,
    tabSize: 2,
    smartIndent: true,
    extraKeys: {
      'Ctrl-Enter': () => options.onRun(),
      'Cmd-Enter': () => options.onRun(),
      'Shift-Ctrl-Enter': () => options.onRunAll(),
      'Shift-Cmd-Enter': () => options.onRunAll(),
      'Ctrl-K': () => options.onGenerate(),
      'Cmd-K': () => options.onGenerate(),
      'Ctrl-Space': () => showHints(true),
      Tab: (editor) => {
        if (copilot.ghost) copilot.accept();
        else if (editor.somethingSelected()) editor.indentSelection('add');
        else editor.replaceSelection('  ');
      },
      Esc: () => (copilot.ghost ? copilot.clear() : CodeMirror.Pass),
      'Ctrl-/': 'toggleComment',
      'Cmd-/': 'toggleComment',
    },
  });

  function hintTables() {
    const tables = {};
    Object.entries(app.state.columns || {}).forEach(([table, columns]) => {
      tables[table] = columns.map((column) => column.name);
    });
    return tables;
  }

  function showHints(manual) {
    if (!CodeMirror.hint || !CodeMirror.hint.sql) return;
    cm.showHint({ hint: CodeMirror.hint.sql, completeSingle: manual, tables: hintTables(), defaultTable: null });
  }

  cm.on('inputRead', (editor, change) => {
    if (change.origin !== '+input' || cm.state.completionActive) return;
    const token = cm.getTokenAt(cm.getCursor());
    if (token.type === 'string' || token.type === 'comment') return;
    if (/^[\w.]$/.test(change.text[0]) && /^[\w.]{2,}$/.test(token.string)) showHints(false);
  });

  const copilot = createCopilot(cm, app, options.onAiStatus || (() => {}));
  cm.on('changes', () => options.onChange && options.onChange(cm.getValue()));

  return { cm, copilot };
}

function createCopilot(cm, app, onStatus) {
  let timer = null;
  let controller = null;
  let sequence = 0;
  const state = { ghost: null };
  const hint = h('div', { class: 'ghost-hint hidden', html: `${icon('sparkles')}<span>${t('Sugerencia IA')} · <kbd>Tab</kbd> ${t('aceptar')} · <kbd>Esc</kbd> ${t('descartar')}</span>` });
  cm.getWrapperElement().parentNode.append(hint);

  function clear() {
    if (state.ghost) {
      state.ghost.marks.forEach((mark) => mark.clear());
      state.ghost = null;
    }
    hint.classList.add('hidden');
  }

  function cancel() {
    clearTimeout(timer);
    if (controller) controller.abort();
    controller = null;
  }

  function show(text, pos) {
    clear();
    if (!text || !text.trim()) return;
    const lines = text.split('\n');
    const marks = [];
    const inlineEl = h('span', { class: 'cm-ghost' }, lines[0]);
    marks.push(cm.setBookmark(pos, { widget: inlineEl, insertLeft: true }));
    if (lines.length > 1) {
      const block = h('div', { class: 'cm-ghost-block' }, lines.slice(1).join('\n'));
      marks.push(cm.addLineWidget(pos.line, block, { above: false }));
    }
    state.ghost = { text, pos, marks };
    hint.classList.remove('hidden');
  }

  async function request() {
    if (!settings.copilot || !hasApiKey() || cm.somethingSelected() || cm.state.completionActive) return;
    const pos = cm.getCursor();
    const rest = cm.getLine(pos.line).slice(pos.ch);
    if (!/^[\s);,]*$/.test(rest)) return;
    const doc = cm.getValue();
    const index = cm.indexFromPos(pos);
    const prefix = doc.slice(0, index);
    if (prefix.trim().length < 3) return;

    const mine = ++sequence;
    controller = new AbortController();
    onStatus(true);
    try {
      const text = await api('complete', {
        ...aiParams('complete'),
        db: app.state.db,
        prefix,
        suffix: doc.slice(index),
      }, { signal: controller.signal });
      if (mine !== sequence || cm.getValue() !== doc || cm.indexFromPos(cm.getCursor()) !== index) return;
      show(text, pos);
    } catch (error) {
      if (error.name !== 'AbortError') console.warn('Autocompletado IA:', error.message);
    } finally {
      if (mine === sequence) onStatus(false);
    }
  }

  cm.on('changes', (editor, changes) => {
    clear();
    cancel();
    const origin = changes[changes.length - 1].origin;
    if (origin === '+input' || origin === '+delete') timer = setTimeout(request, COPILOT_DELAY);
  });
  cm.on('cursorActivity', () => {
    if (state.ghost && CodeMirror.cmpPos(cm.getCursor(), state.ghost.pos) !== 0) clear();
  });
  cm.on('blur', () => { cancel(); onStatus(false); });

  return {
    get ghost() { return state.ghost; },
    clear,
    accept() {
      if (!state.ghost) return;
      const { text, pos } = state.ghost;
      clear();
      cm.replaceRange(text, pos);
    },
  };
}
