// Agentic chat: Claude decides which tools to call; the browser runs the loop and asks approval for writes.

import { api, aiParams, hasApiKey, AI_DISABLED } from './api.js';
import { Grid } from './grid.js';
import { renderChart } from './chart.js';
import { h, icon, esc, markdown, highlightSql, copyText, store, menu, timeAgo, toast, confirmDialog, fmtNumber, fmtRows, fmtBytes } from './util.js';
import { t, translateMessage } from './i18n.js';

const MAX_CHATS = 30;
const MAX_STEPS = 25;
const STORED_ROWS = 50;
const MAX_IMAGE_SIDE = 1568;
const MAX_IMAGE_B64 = 4_500_000;
const MAX_PDF_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 100_000;
const MAX_REQUEST_CHARS = 20_000_000;
const DIRECT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const TEXT_FILES = /\.(csv|tsv|txt|json|sql|md|xml|log|ya?ml|html?)$/i;
const FILE_ACCEPT = 'image/*,.pdf,.csv,.tsv,.txt,.json,.sql,.md,.xml,.log,.yaml,.yml,.html,.htm';

const SUGGESTIONS = [
  ['columns', t('Describe el esquema de esta base de datos y cómo se relacionan las tablas')],
  ['rows', t('¿Cuáles son las tablas más grandes y cuántos registros tiene cada una?')],
  ['chart', t('Grafica la cantidad de registros creados por mes en la tabla principal')],
  ['search', t('Busca problemas de calidad de datos: nulos, duplicados o valores extraños')],
];

const TOOLS = {
  list_tables: { icon: 'table', title: t('Listar tablas'), sub: (input) => input.database || '' },
  describe_table: { icon: 'columns', title: t('Estructura'), sub: (input) => input.table || '' },
  run_query: { icon: 'code', title: t('Consulta SQL'), sub: (input) => (input.sql || '').replace(/\s+/g, ' ') },
  render_chart: { icon: 'chart', title: t('Gráfico'), sub: (input) => input.title || (input.sql || '').replace(/\s+/g, ' ') },
};

export class Chat {
  constructor(app, root) {
    this.app = app;
    this.root = root;
    this.chats = store('chats') || [];
    this.current = null;
    this.running = false;
    this.cards = new Map();
    this.build();
    this.render();
  }

  build() {
    this.titleEl = h('h2', {}, t('Nuevo chat'));
    this.dbChip = h('span', { class: 'db-chip', title: t('El asistente trabaja sobre esta base de datos') });
    const head = h('div', { class: 'chat-head' }, this.titleEl, this.dbChip,
      h('button', { type: 'button', class: 'btn btn-ghost', html: `${icon('history')}${t('Historial')}`, onclick: (e) => this.showHistory(e.currentTarget) }),
      h('button', { type: 'button', class: 'btn', html: `${icon('plus')}${t('Nuevo chat')}`, onclick: () => this.newChat() }));

    this.messagesEl = h('div', { class: 'chat-messages' });
    this.scrollEl = h('div', { class: 'chat-scroll' }, this.messagesEl);
    this.input = h('textarea', { rows: '1', placeholder: t('Pregunta lo que quieras sobre tus datos…') });
    this.sendBtn = h('button', { type: 'button', class: 'send', title: t('Enviar'), html: icon('send'), onclick: () => (this.running ? this.stop() : this.submit()) });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.submit(); }
    });
    this.input.addEventListener('input', () => this.autosize());
    this.input.addEventListener('paste', (e) => {
      const files = [...e.clipboardData.files];
      if (files.length && !e.clipboardData.types.includes('text/plain')) {
        e.preventDefault();
        this.addFiles(files);
      }
    });

    this.attachments = [];
    this.attachEl = h('div', { class: 'attachments hidden' });
    const fileInput = h('input', { type: 'file', multiple: true, accept: FILE_ACCEPT, hidden: true });
    fileInput.addEventListener('change', () => {
      const files = [...fileInput.files];
      fileInput.value = '';
      this.addFiles(files);
    });
    const attachBtn = h('button', { type: 'button', class: 'attach', title: t('Adjuntar imágenes o archivos (también puedes pegarlos o arrastrarlos)'), html: icon('paperclip'), onclick: () => fileInput.click() });

    const chatEl = h('div', { class: 'chat' }, head, this.scrollEl,
      h('div', { class: 'composer-wrap' },
        h('div', { class: 'composer' }, this.attachEl, attachBtn, this.input, this.sendBtn, fileInput),
        h('div', { class: 'composer-hint' }, t('Enter para enviar · Shift+Enter nueva línea · Pega o arrastra imágenes, PDF o CSV · Todo se ejecuta con tus permisos MySQL y las consultas que modifican datos piden tu aprobación'))));
    chatEl.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      chatEl.classList.add('dropping');
    });
    chatEl.addEventListener('dragleave', (e) => {
      if (!chatEl.contains(e.relatedTarget)) chatEl.classList.remove('dropping');
    });
    chatEl.addEventListener('drop', (e) => {
      chatEl.classList.remove('dropping');
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      this.addFiles([...e.dataTransfer.files]);
    });
    this.root.append(chatEl);
    this.updateDb();
    this.updateComposer();
  }

  autosize() {
    this.input.style.height = 'auto';
    this.input.style.height = Math.min(200, this.input.scrollHeight) + 'px';
    this.updateComposer();
  }

  updateComposer() {
    this.sendBtn.classList.toggle('stop', this.running);
    this.sendBtn.innerHTML = icon(this.running ? 'stop' : 'send');
    this.sendBtn.title = this.running ? t('Detener') : t('Enviar');
    this.sendBtn.disabled = !this.running && !this.input.value.trim() && !this.attachments.length;
  }

  async addFiles(files) {
    for (const file of files) {
      try {
        this.attachments.push(await readAttachment(file));
      } catch (error) {
        toast(error.message, 'error', 6000);
      }
    }
    this.renderAttachments();
    this.focus();
  }

  renderAttachments() {
    this.attachEl.replaceChildren(...this.attachments.map((file) => h('span', { class: 'attachment', title: file.name },
      file.url ? h('img', { src: file.url, alt: '' }) : h('span', { html: icon('file') }),
      h('span', { class: 'attachment-name' }, file.name),
      h('button', {
        type: 'button',
        class: 'attachment-remove',
        title: t('Quitar'),
        html: icon('x'),
        onclick: () => {
          this.attachments.splice(this.attachments.indexOf(file), 1);
          this.renderAttachments();
        },
      }))));
    this.attachEl.classList.toggle('hidden', !this.attachments.length);
    this.updateComposer();
  }

  updateDb() {
    this.dbChip.innerHTML = icon('database') + esc(this.app.state.db || t('Sin base de datos'));
  }

  focus() {
    setTimeout(() => this.input.focus(), 0);
  }

  ask(text) {
    if (this.running) return;
    this.newChat();
    this.input.value = text;
    this.autosize();
    this.submit();
  }

  newChat() {
    if (this.running) return;
    this.current = null;
    this.render();
    this.focus();
  }

  load(chat) {
    if (this.running) return;
    this.current = chat;
    this.render();
  }

  save() {
    if (!this.current || !this.current.messages.length) return;
    this.current.updated = Date.now();
    if (!this.chats.includes(this.current)) this.chats.unshift(this.current);
    this.chats.sort((a, b) => b.updated - a.updated);
    this.chats = this.chats.slice(0, MAX_CHATS);
    while (!store('chats', this.chats.map(compactChat)) && this.chats.length > 1) this.chats.pop();
  }

  showHistory(anchor) {
    const rect = anchor.getBoundingClientRect();
    if (!this.chats.length) {
      toast(t('Aún no hay conversaciones guardadas.'), 'info');
      return;
    }
    const el = menu(rect.left, rect.bottom + 4, [
      ...this.chats.map((chat) => ({ label: chat.title, meta: timeAgo(chat.updated), icon: 'message', onClick: () => this.load(chat) })),
      '-',
      { label: t('Borrar historial'), icon: 'trash', danger: true, onClick: () => this.clearHistory() },
    ]);
    el.classList.add('menu-list');
    el.style.width = '380px';
    el.style.left = Math.max(8, Math.min(rect.left, innerWidth - 388)) + 'px';
  }

  async clearHistory() {
    if (!(await confirmDialog(t('Borrar historial'), t('¿Eliminar todas las conversaciones guardadas en este navegador?'), { okLabel: t('Borrar'), danger: true }))) return;
    this.chats = [];
    store('chats', []);
    this.newChat();
  }

  /* ---------- Rendering ---------- */

  render() {
    this.cards.clear();
    this.aiBody = null;
    this.messagesEl.replaceChildren();
    this.titleEl.textContent = this.current ? this.current.title : t('Nuevo chat');
    if (!this.current || !this.current.messages.length) {
      this.renderEmpty();
      return;
    }
    for (const message of this.current.messages) {
      if (message.role === 'assistant') {
        this.renderAssistant(message.content);
        continue;
      }
      const blocks = toBlocks(message.content);
      for (const block of blocks) {
        if (block.type !== 'tool_result') continue;
        const card = this.cards.get(block.tool_use_id);
        if (card) card.setResult(this.current.displays[block.tool_use_id], block.is_error, block.content);
      }
      const own = blocks.filter((block) => block.type !== 'tool_result');
      if (own.length) this.renderUser(own);
    }
    this.scrollToBottom(true);
  }

  renderEmpty() {
    this.messagesEl.append(h('div', { class: 'chat-empty' },
      h('span', { class: 'brand-logo' }),
      h('h1', {}, t('¿Qué quieres saber de tus datos?')),
      h('p', {}, t('El asistente explora el esquema, ejecuta consultas y grafica resultados por ti. Pídele análisis, reportes o cambios: cualquier modificación te pedirá aprobación.')),
      hasApiKey() ? null : h('div', { class: 'chat-error', style: 'margin-bottom:24px' }, AI_DISABLED),
      h('div', { class: 'suggestions' }, SUGGESTIONS.map(([name, text]) => h('button', {
        type: 'button',
        class: 'suggestion',
        html: icon(name) + `<span>${esc(text)}</span>`,
        onclick: () => { this.input.value = text; this.submit(); },
      })))));
  }

  scrollToBottom(force = false) {
    const el = this.scrollEl;
    if (force || el.scrollHeight - el.scrollTop - el.clientHeight < 240) el.scrollTop = el.scrollHeight;
  }

  renderUser(content) {
    this.aiBody = null;
    const blocks = toBlocks(content);
    const files = blocks.filter(isAttachment).map(attachmentPreview);
    const text = blocks.filter((block) => block.type === 'text' && !isAttachment(block)).map((block) => block.text).join('\n\n');
    this.messagesEl.append(h('div', { class: 'msg-user' }, files.length ? h('div', { class: 'msg-files' }, files) : null, text));
    this.scrollToBottom(true);
  }

  ensureAiBody() {
    if (!this.aiBody) {
      this.aiBody = h('div', { class: 'msg-body' });
      this.messagesEl.append(h('div', { class: 'msg-ai' }, h('div', { class: 'avatar', html: icon('sparkles') }), this.aiBody));
    }
    return this.aiBody;
  }

  renderAssistant(content) {
    const body = this.ensureAiBody();
    for (const block of content) {
      if (block.type === 'text' && block.text.trim()) body.append(this.renderMarkdown(block.text));
      if (block.type === 'tool_use') body.append(this.createStep(block).el);
    }
    this.scrollToBottom();
  }

  renderMarkdown(text) {
    const el = h('div', { class: 'md' });
    for (const part of markdown(text)) {
      if (typeof part === 'string') {
        el.insertAdjacentHTML('beforeend', part);
        continue;
      }
      const isSql = /^(sql|mysql)?$/i.test(part.lang) && /\b(select|insert|update|delete|create|alter|show|with|drop)\b/i.test(part.code);
      el.append(h('div', { class: 'codeblock' },
        h('div', { class: 'codeblock-head' }, h('span', {}, part.lang || t('código')),
          isSql ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', html: `${icon('play')}${t('Abrir en editor')}`, onclick: () => this.app.openQuery(part.code) }) : null,
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', html: `${icon('copy')}${t('Copiar')}`, onclick: () => copyText(part.code) })),
        h('pre', { html: isSql ? highlightSql(part.code) : esc(part.code) })));
    }
    return el;
  }

  renderThinking() {
    const el = h('div', { class: 'thinking', html: `<span class="spinner"></span><span class="shimmer">${t('Pensando…')}</span>` });
    this.ensureAiBody().append(el);
    this.scrollToBottom();
    return el;
  }

  renderError(message) {
    this.ensureAiBody().append(h('div', { class: 'chat-error' }, message));
    this.scrollToBottom();
  }

  createStep(use) {
    const tool = TOOLS[use.name] || { icon: 'wand', title: use.name, sub: () => '' };
    const input = use.input || {};
    const status = h('span', { class: 'step-status' });
    const body = h('div', { class: 'step-body' });
    const el = h('div', { class: 'step' },
      h('div', { class: 'step-head', onclick: () => el.classList.toggle('collapsed') },
        h('span', { class: 'step-icon', html: icon(tool.icon) }),
        h('span', { class: 'step-title' }, tool.title),
        h('span', { class: 'step-sub' }, tool.sub(input)),
        status),
      body);
    if (input.sql) body.append(h('pre', { class: 'code step-sql', html: highlightSql(input.sql) }));
    else el.classList.add('collapsed');

    const step = {
      el,
      setStatus(kind, text) {
        const icons = { ok: icon('check'), err: icon('alert'), wait: icon('alert'), run: '<span class="spinner"></span>' };
        status.className = 'step-status ' + kind;
        status.innerHTML = (icons[kind] || '') + esc(text);
      },
      setResult: (display, isError, forModel) => this.fillStep(step, use, body, display, isError, forModel),
      askApproval: (warning) => new Promise((resolve) => {
        el.classList.remove('collapsed');
        el.classList.add('approval');
        const finish = (ok) => {
          this.pendingApproval = null;
          el.classList.remove('approval');
          box.remove();
          resolve(ok);
        };
        const box = h('div', { class: 'approval-box' },
          h('div', { class: 'warn', html: `${icon('alert')}${t('Claude quiere ejecutar una consulta que modifica datos o estructura')}` }),
          warning ? h('div', { class: 'danger-note' }, translateMessage(warning)) : null,
          h('div', { class: 'actions' },
            h('button', { type: 'button', class: 'btn', onclick: () => finish(false) }, t('Rechazar')),
            h('button', { type: 'button', class: warning ? 'btn btn-danger' : 'btn btn-primary', html: `${icon('check')}${t('Aprobar y ejecutar')}`, onclick: () => finish(true) })));
        body.append(box);
        this.pendingApproval = finish;
        this.scrollToBottom(true);
      }),
    };
    this.cards.set(use.id, step);
    return step;
  }

  fillStep(step, use, body, display, isError, forModel) {
    const input = use.input || {};
    body.replaceChildren();
    if (!display) {
      step.setStatus(isError ? 'err' : 'ok', isError ? t('error') : t('listo'));
      if (input.sql) body.append(h('pre', { class: 'code step-sql', html: highlightSql(input.sql) }));
      if (isError) {
        body.append(h('div', { class: 'step-error' }, typeof forModel === 'string' ? forModel : t('Error')));
        step.el.classList.remove('collapsed');
      }
      return;
    }

    if (use.name === 'list_tables') {
      step.setStatus('ok', t('{count} tablas', { count: display.count }));
      step.el.classList.add('collapsed');
      return;
    }
    if (use.name === 'describe_table') {
      body.append(h('pre', { class: 'code', html: highlightSql(display.create || '') }));
      step.setStatus('ok', t('listo'));
      step.el.classList.add('collapsed');
      return;
    }

    const results = display.results || [];
    const sqlEl = h('pre', { class: 'code step-sql hidden', html: highlightSql(input.sql || '') });
    body.append(sqlEl);
    const content = h('div');
    body.append(content);
    let summary = '';
    let failed = false;

    if (use.name === 'render_chart' && results[0] && results[0].columns) {
      content.append(renderChart(input, results[0]));
      const dataEl = h('div', { class: 'hidden' });
      new Grid(dataEl).setData({ columns: results[0].columns, rows: results[0].rows });
      body.append(dataEl);
      summary = t('{count} puntos', { count: fmtNumber(results[0].rows.length) });
      step.extra = h('button', { type: 'button', class: 'btn btn-ghost btn-sm', html: `${icon('table')}${t('Datos')}`, onclick: () => dataEl.classList.toggle('hidden') });
    } else {
      for (const result of results) {
        if (result.error) {
          failed = true;
          content.append(h('div', { class: 'step-error' }, result.error));
        } else if (result.columns) {
          new Grid(content).setData({ columns: result.columns, rows: result.rows });
          summary = t('{count} filas · {time} ms', { count: fmtNumber(result.rows.length) + (result.truncated ? '+' : ''), time: result.time });
        } else {
          content.append(h('div', { class: 'step-error', style: 'color:var(--success)' }, `✓ ${t('{rows} afectadas', { rows: fmtRows(result.affected) })}`));
          summary = t('{rows} afectadas', { rows: fmtRows(result.affected) });
        }
      }
    }

    step.setStatus(failed ? 'err' : 'ok', failed ? t('error') : summary || t('listo'));
    body.append(h('div', { class: 'step-actions' },
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', html: `${icon('code')}SQL`, onclick: () => sqlEl.classList.toggle('hidden') }),
      step.extra || null,
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', html: `${icon('play')}${t('Abrir en editor')}`, onclick: () => this.app.openQuery(input.sql || '') }),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', html: `${icon('copy')}${t('Copiar SQL')}`, onclick: () => copyText(input.sql || '') })));
    step.el.classList.remove('collapsed');
  }

  /* ---------- Agent loop ---------- */

  setRunning(running) {
    this.running = running;
    this.updateComposer();
  }

  async submit() {
    const text = this.input.value.trim();
    const files = this.attachments;
    if ((!text && !files.length) || this.running) return;
    if (!hasApiKey()) {
      toast(AI_DISABLED, 'info');
      return;
    }
    this.input.value = '';
    this.attachments = [];
    this.renderAttachments();
    this.autosize();

    if (!this.current) {
      this.current = { id: Date.now().toString(36), title: (text || files[0].name).slice(0, 80), messages: [], displays: {}, updated: Date.now() };
      this.render();
      this.messagesEl.replaceChildren();
    }
    const blocks = [...files.map((file) => file.block), ...(text ? [{ type: 'text', text }] : [])];
    const messages = this.current.messages;
    const last = messages[messages.length - 1];
    if (last && last.role === 'user') last.content = [...toBlocks(last.content), ...blocks];
    else messages.push({ role: 'user', content: blocks });
    this.renderUser(blocks);
    this.save();

    this.controller = new AbortController();
    this.partial = [];
    this.setRunning(true);
    try {
      await this.loop();
    } catch (error) {
      if (error.name !== 'AbortError') this.renderError(error.message);
      else this.renderError(t('Detenido.'));
    } finally {
      this.closeDanglingTools();
      this.setRunning(false);
      this.save();
    }
  }

  async loop() {
    const chat = this.current;
    for (let i = 0; i < MAX_STEPS; i++) {
      if (JSON.stringify(chat.messages).length > MAX_REQUEST_CHARS) throw new Error(t('La conversación tiene demasiados adjuntos para enviarla. Empieza un chat nuevo.'));
      const thinking = this.renderThinking();
      let response;
      try {
        response = await api('chat', { ...aiParams('chat'), db: this.app.state.db, messages: chat.messages }, { signal: this.controller.signal });
      } finally {
        thinking.remove();
      }
      chat.messages.push({ role: 'assistant', content: response.content });
      this.renderAssistant(response.content);
      this.save();

      const uses = response.content.filter((block) => block.type === 'tool_use');
      if (response.stop_reason !== 'tool_use' || !uses.length) return;

      this.partial = [];
      for (const use of uses) this.partial.push(await this.runTool(use));
      chat.messages.push({ role: 'user', content: this.partial });
      this.partial = [];
      this.save();
    }
    this.renderError(t('Se alcanzó el máximo de pasos. Pídele que continúe si es necesario.'));
  }

  async runTool(use) {
    const step = this.cards.get(use.id);
    const signal = this.controller.signal;
    const payload = { name: use.name, input: use.input || {}, db: this.app.state.db };
    step.setStatus('run', t('ejecutando'));
    try {
      let result = await api('tool', payload, { signal });
      if (result.needsApproval) {
        step.setStatus('wait', t('esperando tu aprobación'));
        const approved = await step.askApproval(result.warning);
        if (!approved) {
          step.setResult(null, true, t('Rechazada por el usuario.'));
          step.setStatus('err', t('rechazada'));
          return { type: 'tool_result', tool_use_id: use.id, content: 'The user rejected this statement. It was NOT executed.', is_error: true };
        }
        step.setStatus('run', t('ejecutando'));
        result = await api('tool', { ...payload, approved: true }, { signal });
        this.app.refreshTables();
      }
      this.current.displays[use.id] = result.display || null;
      step.setResult(result.display, result.isError, result.forModel);
      const toolResult = { type: 'tool_result', tool_use_id: use.id, content: result.forModel || '(empty result)' };
      if (result.isError) toolResult.is_error = true;
      return toolResult;
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      step.setResult(null, true, error.message);
      return { type: 'tool_result', tool_use_id: use.id, content: 'Error: ' + error.message, is_error: true };
    }
  }

  stop() {
    if (this.controller) this.controller.abort();
    if (this.pendingApproval) this.pendingApproval(false);
  }

  /**
   * Keeps the conversation valid for the API when a run is interrupted between tool_use and tool_result.
   */
  closeDanglingTools() {
    const messages = this.current ? this.current.messages : [];
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant') return;
    const uses = last.content.filter((block) => block.type === 'tool_use');
    if (!uses.length) return;
    const done = new Map((this.partial || []).map((result) => [result.tool_use_id, result]));
    messages.push({
      role: 'user',
      content: uses.map((use) => done.get(use.id) || { type: 'tool_result', tool_use_id: use.id, content: 'Interrupted by the user before running.', is_error: true }),
    });
    this.partial = [];
  }
}

function toBlocks(content) {
  return typeof content === 'string' ? [{ type: 'text', text: content }] : content;
}

function compactChat(chat) {
  const displays = {};
  for (const [id, display] of Object.entries(chat.displays || {})) {
    displays[id] = display && display.results
      ? { ...display, results: display.results.map((r) => (r.rows ? { ...r, rows: r.rows.slice(0, STORED_ROWS), truncated: r.truncated || r.rows.length > STORED_ROWS } : r)) }
      : display;
  }
  const messages = chat.messages.map((message) => (message.role === 'user' && Array.isArray(message.content)
    ? { ...message, content: message.content.map((block) => (isAttachment(block) ? { type: 'text', text: `<file name="${attachmentName(block)}" omitted="true">(attachment not kept in the chat history)</file>` } : block)) }
    : message));
  return { ...chat, messages, displays };
}

/* ---------- Attachments ---------- */

function isAttachment(block) {
  return block.type === 'image' || block.type === 'document' || (block.type === 'text' && block.text.startsWith('<file name="'));
}

function attachmentName(block) {
  if (block.type === 'image') return 'imagen';
  if (block.type === 'document') return block.title || 'documento.pdf';
  return block.text.match(/^<file name="([^"]*)"/)[1];
}

function attachmentPreview(block) {
  if (block.type === 'image') return h('img', { class: 'msg-image', src: `data:${block.source.media_type};base64,${block.source.data}`, alt: '' });
  const name = attachmentName(block);
  return h('span', { class: 'attachment', title: name }, h('span', { html: icon('file') }), h('span', { class: 'attachment-name' }, name));
}

async function readAttachment(file) {
  const name = (file.name || 'archivo').replace(/["<>]/g, '');
  if (file.type.startsWith('image/')) {
    const { mediaType, data } = await readImage(file, name);
    return { name, url: `data:${mediaType};base64,${data}`, block: { type: 'image', source: { type: 'base64', media_type: mediaType, data } } };
  }
  if (file.type === 'application/pdf' || /\.pdf$/i.test(name)) {
    if (file.size > MAX_PDF_BYTES) throw new Error(t('{name}: el PDF pesa {size}; el máximo es {max}.', { name, size: fmtBytes(file.size), max: fmtBytes(MAX_PDF_BYTES) }));
    return { name, block: { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: await readBase64(file, name) }, title: name } };
  }
  if (file.type.startsWith('text/') || TEXT_FILES.test(name)) {
    const text = await file.text();
    const cut = text.length > MAX_TEXT_CHARS;
    return { name, block: { type: 'text', text: `<file name="${name}"${cut ? ' truncated="true"' : ''}>\n${cut ? text.slice(0, MAX_TEXT_CHARS) : text}\n</file>` } };
  }
  throw new Error(t('{name}: formato no soportado. Adjunta imágenes, PDF o archivos de texto (CSV, JSON, SQL, TXT…). Un Excel puedes guardarlo como CSV.', { name }));
}

/**
 * Images go to Claude as base64; large ones are scaled down to the size Claude actually uses.
 */
async function readImage(file, name) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(t('{name}: no se pudo leer la imagen.', { name })));
      el.src = url;
    });
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale === 1 && DIRECT_IMAGE_TYPES.includes(file.type) && file.size * 4 / 3 < MAX_IMAGE_B64) {
      return { mediaType: file.type, data: await readBase64(file, name) };
    }
    const canvas = h('canvas', { width: Math.round(img.naturalWidth * scale), height: Math.round(img.naturalHeight * scale) });
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    if (file.type === 'image/png') {
      const data = canvas.toDataURL('image/png').split(',')[1];
      if (data.length < MAX_IMAGE_B64) return { mediaType: 'image/png', data };
    }
    return { mediaType: 'image/jpeg', data: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function readBase64(file, name) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error(t('{name}: no se pudo leer el archivo.', { name })));
    reader.readAsDataURL(file);
  });
}
