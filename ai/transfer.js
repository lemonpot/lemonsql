// Export and import dialogs on top of phpMyAdmin's own export/import engine: the classic
// form provides every default and format option, the dialog shows the essentials.

import { config } from './api.js';
import { field, select, opts, checkbox, checkList, input, errorBox } from './forms.js';
import { h, icon, toast, modal, fmtBytes } from './util.js';
import { t } from './i18n.js';

const FORMAT_LABELS = {
  sql: 'SQL', csv: 'CSV', excel: t('CSV para Excel'), json: 'JSON', xml: 'XML', yaml: 'YAML', ods: t('Hoja de cálculo (ODS)'),
  odt: t('Documento de texto (ODT)'), htmlword: 'Microsoft Word', pdf: 'PDF', latex: 'LaTeX', mediawiki: t('Tabla MediaWiki'),
  texytext: 'Texy! text', phparray: t('Array de PHP'), codegen: 'CodeGen', ldi: t('CSV con LOAD DATA'), shp: 'ESRI Shape File',
};

function classicUrl(route, params = {}) {
  return config.classicUrl.replace('route=/', 'route=' + route) + '&' + new URLSearchParams(params);
}

function textOf(html) {
  return new DOMParser().parseFromString(String(html || ''), 'text/html').body.textContent.replace(/\s*\n\s*/g, '\n').trim();
}

async function classicForm(route, params, selector) {
  const response = await fetch(classicUrl(route, { ...params, ajax_request: 'true', ajax_page_request: 'true' }), { credentials: 'same-origin' });
  let json;
  try {
    json = await response.json();
  } catch {
    throw new Error(t('phpMyAdmin no devolvió el formulario. Recarga la página e inténtalo de nuevo.'));
  }
  const form = new DOMParser().parseFromString(json.message || '', 'text/html').querySelector(selector);
  if (!form) throw new Error(textOf(json.error) || t('Tu usuario no tiene acceso a esta función de phpMyAdmin.'));
  return document.importNode(form, true);
}

// Name/value pairs that submitting the controls inside `root` would send.
function controlValues(root) {
  const pairs = [];
  for (const el of root.querySelectorAll('input[name], select[name], textarea[name]')) {
    if (el.disabled || el.type === 'file' || ((el.type === 'checkbox' || el.type === 'radio') && !el.checked)) continue;
    if (el.multiple) [...el.selectedOptions].forEach((o) => pairs.push([el.name, o.value]));
    else pairs.push([el.name, el.value]);
  }
  return pairs;
}

// "Advanced options" box showing phpMyAdmin's own option section of the chosen format.
function formatOptions(form, hideNames = () => []) {
  const box = h('div', { class: 'pma-options' });
  const details = h('details', { class: 'advanced' }, h('summary', {}, t('Opciones avanzadas del formato')), box);
  const sections = {};
  return {
    el: details,
    show(format) {
      if (!sections[format]) {
        const section = form.querySelector(`#${format}_options`) || h('div');
        section.querySelector('h3')?.remove();
        section.removeAttribute('style');
        for (const name of hideNames(format)) {
          section.querySelectorAll(`[name="${name}"]`).forEach((el) => (el.closest('li') || el.parentElement).classList.add('hidden'));
        }
        sections[format] = section;
      }
      box.replaceChildren(sections[format]);
      details.classList.toggle('hidden', !sections[format].querySelector('input:not([type=hidden]), select, textarea'));
      return sections[format];
    },
    values: (format) => (sections[format] ? controlValues(sections[format]) : []),
  };
}

function postDownload(action, pairs) {
  let frame = document.querySelector('iframe[name="pmaai-download"]');
  if (!frame) {
    frame = h('iframe', { name: 'pmaai-download', class: 'hidden' });
    document.body.append(frame);
    frame.addEventListener('load', () => {
      const text = frame.contentDocument?.body?.textContent.trim();
      if (text) toast(t('phpMyAdmin no pudo exportar: {text}', { text: text.slice(0, 300) }), 'error', 10000);
    });
  }
  const form = h('form', { method: 'post', action, target: 'pmaai-download', class: 'hidden' }, pairs.map(([name, value]) => {
    const el = h('input', { type: 'hidden', name });
    el.value = value;
    return el;
  }));
  document.body.append(form);
  form.submit();
  form.remove();
}

function levelOf(db, table) {
  return table ? 'table' : db ? 'database' : 'server';
}

function levelParams(db, table) {
  return table ? { db, table } : db ? { db } : {};
}

/* ---------- Export ---------- */

export async function exportDialog(app, { db = '', table = '' } = {}) {
  const level = levelOf(db, table);
  let form;
  try {
    form = await classicForm(`/${level}/export`, { ...levelParams(db, table), ...(table ? { single_table: 'true' } : {}) }, 'form[name=dump]');
  } catch (error) {
    toast(error.message, 'error');
    return;
  }

  const whatSelect = form.querySelector('select[name=what]');
  const format = select([...whatSelect.options].map((o) => ({ value: o.value, label: FORMAT_LABELS[o.value] || o.textContent.trim() })), whatSelect.value || 'sql');
  const content = select(opts(['structure_and_data', 'structure', 'data'], { structure_and_data: t('Estructura y datos'), structure: t('Solo estructura'), data: t('Solo datos') }), 'structure_and_data');
  const contentField = field(t('Contenido'), content);

  let list = null;
  if (level !== 'table') {
    const controls = [...form.querySelectorAll(level === 'server' ? 'select[name="db_select[]"] option, input[name="db_select[]"]' : 'input[name="table_select[]"]')];
    const values = controls.map((c) => c.value);
    list = values.length ? checkList(values, controls.filter((c) => c.selected || c.checked).map((c) => c.value)) : null;
  }
  const filename = input(form.querySelector('[name=filename_template]')?.value || '', { class: 'input mono' });
  const compressionValues = [...form.querySelectorAll('select[name=compression] option')].map((o) => o.value);
  const compression = select(opts(compressionValues.length ? compressionValues : ['none'], { none: t('Sin compresión'), zip: 'ZIP', gzip: 'GZIP' }), 'none');
  const options = formatOptions(form, (what) => [`${what}_structure_or_data`]);

  const sync = () => {
    const section = options.show(format.value);
    contentField.classList.toggle('hidden', !section.querySelector(`[name="${format.value}_structure_or_data"]`));
  };
  format.addEventListener('change', sync);
  sync();

  const target = table ? t('la tabla {table}', { table }) : db ? t('la base {db}', { db }) : t('el servidor');
  modal({
    title: t('Exportar {target}', { target }),
    width: 640,
    body: h('div', { class: 'struct-form' },
      h('div', { class: 'field-grid' }, field(t('Formato'), format), contentField),
      list ? field(level === 'server' ? t('Bases de datos') : t('Tablas'), list) : null,
      h('div', { class: 'field-grid' },
        field(t('Nombre del archivo'), filename, { help: t('@SERVER@, @DATABASE@ y @TABLE@ se reemplazan; la extensión se agrega sola.') }),
        field(t('Compresión'), compression)),
      options.el),
    actions: [
      { label: t('Cancelar') },
      {
        label: t('Exportar'),
        kind: 'primary',
        onClick: (close) => {
          const what = format.value;
          const chosen = list ? list.read() : [];
          if (list && !chosen.length) { toast(level === 'server' ? t('Elige al menos una base de datos.') : t('Elige al menos una tabla.'), 'error'); return; }
          const replaced = ['what', 'quick_or_custom', 'export_method', 'structure_or_data_forced', 'table_select[]', 'table_structure[]', 'table_data[]',
            'db_select[]', 'filename_template', 'compression', 'remember_template', `${what}_structure_or_data`];
          const pairs = controlValues(form).filter(([name]) => !replaced.includes(name));
          pairs.push(...options.values(what).filter(([name]) => name !== `${what}_structure_or_data`));
          pairs.push(['what', what], ['quick_or_custom', 'custom'], ['export_method', 'custom'], ['structure_or_data_forced', '1'],
            ['filename_template', filename.value], ['compression', compression.value]);
          if (!contentField.classList.contains('hidden')) pairs.push([`${what}_structure_or_data`, content.value]);
          chosen.forEach((name) => pairs.push([level === 'server' ? 'db_select[]' : 'table_select[]', name]));
          postDownload(classicUrl('/export'), pairs);
          toast(t('Preparando la descarga…'), 'info');
          close();
        },
      },
    ],
  });
}

/* ---------- Import ---------- */

export async function importDialog(app, { db = '', table = '' } = {}) {
  const level = levelOf(db, table);
  let form;
  try {
    form = await classicForm(`/${level}/import`, levelParams(db, table), '#import_file_form');
  } catch (error) {
    toast(error.message, 'error');
    return;
  }

  const formatSelect = form.querySelector('select[name=format]');
  const formatValues = [...formatSelect.options].map((o) => o.value);
  const format = select(formatValues.map((v) => ({ value: v, label: FORMAT_LABELS[v] || v })), formatSelect.value || 'sql');
  const maxSize = Number(form.querySelector('[name=MAX_FILE_SIZE]')?.value || 0);
  const file = h('input', { type: 'file', class: 'input' });
  const charsetSelect = form.querySelector('select[name=charset_of_file]');
  const charset = charsetSelect ? select([...charsetSelect.options].map((o) => ({ value: o.value, label: o.textContent.trim() })), charsetSelect.value) : null;
  const fkChecks = checkbox(t('Revisar claves foráneas'), form.querySelector('input[type=checkbox][name=fk_checks]')?.checked ?? true);
  const allowInterrupt = checkbox(t('Permitir interrumpir si se acerca el límite de tiempo (archivos grandes)'), form.querySelector('[name=allow_interrupt]')?.checked ?? true);
  const skip = input(form.querySelector('[name=skip_queries]')?.value || '0', { type: 'number', min: '0', class: 'input mono' });
  const options = formatOptions(form);
  const result = h('div');

  file.addEventListener('change', () => {
    const name = file.files[0]?.name.toLowerCase() || '';
    const ext = name.replace(/\.(gz|bz2|zip)$/, '').split('.').pop();
    if (formatValues.includes(ext)) { format.value = ext; options.show(ext); }
  });
  format.addEventListener('change', () => options.show(format.value));
  options.show(format.value);

  let busy = false;
  const target = table ? t('la tabla {table}', { table }) : db ? t('la base {db}', { db }) : t('el servidor');
  const dlg = modal({
    title: t('Importar a {target}', { target }),
    width: 640,
    body: h('div', { class: 'struct-form' },
      field(t('Archivo'), file, { help: `${t('Puede estar comprimido (gzip, bzip2, zip).')}${maxSize ? ' ' + t('Máximo {size}.', { size: fmtBytes(maxSize) }) : ''}` }),
      h('div', { class: 'field-grid' }, field(t('Formato'), format), charset ? field(t('Juego de caracteres del archivo'), charset) : h('div')),
      h('div', { class: 'field-grid' }, field(t('Omitir las primeras consultas o filas'), skip), h('div')),
      h('div', { class: 'field-row checks' }, fkChecks.el, allowInterrupt.el),
      options.el,
      result),
    actions: [
      { label: t('Cerrar') },
      {
        label: t('Importar'),
        kind: 'primary',
        onClick: async () => {
          if (busy) return;
          const upload = file.files[0];
          if (!upload) { toast(t('Elige un archivo.'), 'error'); return; }
          if (maxSize && upload.size > maxSize) { toast(t('El archivo pesa {size}; el máximo es {max}.', { size: fmtBytes(upload.size), max: fmtBytes(maxSize) }), 'error'); return; }
          const replaced = ['format', 'charset_of_file', 'fk_checks', 'allow_interrupt', 'skip_queries'];
          const body = new FormData();
          [...controlValues(form).filter(([name]) => !replaced.includes(name)), ...options.values(format.value)]
            .forEach(([name, value]) => body.append(name, value));
          body.append('format', format.value);
          if (charset) body.append('charset_of_file', charset.value);
          body.append('fk_checks', fkChecks.box.checked ? '1' : '0');
          if (allowInterrupt.box.checked) body.append('allow_interrupt', 'yes');
          body.append('skip_queries', skip.value || '0');
          body.append('import_file', upload);
          body.append('ajax_request', 'true');

          busy = true;
          const button = dlg.box.querySelector('.modal-foot .btn-primary');
          button.disabled = true;
          result.replaceChildren(h('div', { class: 'muted', html: `<span class="spinner"></span> ${t('Importando…')}` }));
          try {
            const response = await fetch(classicUrl('/import'), { method: 'POST', body, credentials: 'same-origin' });
            let json;
            try { json = await response.json(); } catch { throw new Error(t('Respuesta inesperada de phpMyAdmin (HTTP {status}).', { status: response.status })); }
            if (!json.success) throw new Error(textOf(json.error || json.message) || t('La importación falló.'));
            result.replaceChildren(h('div', { class: 'message-box success' }, h('h4', { html: `${icon('check')}${t('Importación terminada')}` }), h('div', { style: 'white-space:pre-wrap' }, textOf(json.message))));
            toast(t('Importación terminada'), 'success');
            app.refreshTables();
          } catch (error) {
            result.replaceChildren(errorBox(error.message, t('No se pudo importar')));
          } finally {
            busy = false;
            button.disabled = false;
          }
        },
      },
    ],
  });
}
