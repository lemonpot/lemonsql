// AI settings dialog.

import { api, config, settings, saveSettings } from './api.js';
import { h, icon, modal, store, toast } from './util.js';

function choose(models, current, pattern) {
  if (models.includes(current)) return current;
  return models.find((m) => pattern.test(m)) || models[0] || current;
}

function fillSelect(select, models, value) {
  const list = models.includes(value) || !value ? models : [value, ...models];
  select.replaceChildren(...list.map((m) => h('option', { value: m, selected: m === value }, m)));
  if (!list.length) select.append(h('option', { value: '' }, 'Prueba la API key para cargar los modelos'));
}

export function openSettings(app) {
  let models = store('models') || [];
  const keyInput = h('input', { class: 'input mono', type: 'password', placeholder: 'sk-ant-…', autocomplete: 'off', spellcheck: 'false' });
  keyInput.value = settings.apiKey;
  const status = h('span');
  const chatModel = h('select', { class: 'input' });
  const completeModel = h('select', { class: 'input' });
  fillSelect(chatModel, models, settings.chatModel);
  fillSelect(completeModel, models, settings.completeModel);
  const copilot = h('input', { type: 'checkbox' });
  copilot.checked = settings.copilot;
  const currentTheme = localStorage.getItem('pmaai.theme') || 'system';
  const themeSeg = h('div', { class: 'seg' }, [['light', 'sun', 'Claro'], ['dark', 'moon', 'Oscuro'], ['system', 'settings', 'Sistema']].map(([value, iconName, label]) => h('button', {
    type: 'button',
    class: value === currentTheme ? 'active' : '',
    html: icon(iconName) + label,
    onclick: (e) => {
      themeSeg.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      e.currentTarget.classList.add('active');
      app.setTheme(value);
    },
  })));

  async function test() {
    status.innerHTML = '<span class="spinner"></span>';
    try {
      models = await api('models', { apiKey: keyInput.value.trim() });
      store('models', models);
      fillSelect(chatModel, models, choose(models, chatModel.value, /sonnet/));
      fillSelect(completeModel, models, choose(models, completeModel.value, /haiku/));
      status.innerHTML = `<span class="badge ok">${icon('check')}Conectado · ${models.length} modelos</span>`;
    } catch (error) {
      status.innerHTML = '';
      status.append(h('span', { class: 'badge err', html: icon('alert') }, error.message));
    }
  }

  const keyField = config.hasServerKey
    ? h('div', { class: 'field' },
      h('label', {}, 'API key de Claude'),
      h('div', { class: 'field-row' }, h('span', { class: 'badge ok', html: `${icon('key')}Configurada en el servidor` }), h('button', { type: 'button', class: 'btn btn-sm', onclick: test }, 'Probar conexión'), status),
      h('div', { class: 'help' }, "El administrador definió $cfg['AiApiKey'] en config.inc.php; no necesitas ingresar una."))
    : h('div', { class: 'field' },
      h('label', {}, 'API key de Claude (Anthropic)'),
      h('div', { class: 'field-row' }, keyInput,
        h('button', { type: 'button', class: 'icon-btn', title: 'Mostrar / ocultar', html: icon('view'), onclick: () => { keyInput.type = keyInput.type === 'password' ? 'text' : 'password'; } }),
        h('button', { type: 'button', class: 'btn', onclick: test }, 'Probar')),
      h('div', { class: 'field-row', style: 'margin-top:8px' }, status),
      h('div', { class: 'help', html: 'Se guarda solo en este navegador y se envía a tu servidor phpMyAdmin, que la usa para llamar a la API de Anthropic. Obtén una en <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>.' }));

  const body = h('div', {},
    keyField,
    h('div', { class: 'field-grid' },
      h('div', { class: 'field' }, h('label', {}, 'Modelo para chat y generación'), chatModel),
      h('div', { class: 'field' }, h('label', {}, 'Modelo para autocompletado'), completeModel)),
    h('div', { class: 'field' },
      h('label', { class: 'switch' }, copilot, h('span', {}, 'Autocompletado IA mientras escribes (tipo Copilot)')),
      h('div', { class: 'help' }, 'Sugiere el resto de la consulta en gris; Tab acepta. Usa un modelo rápido (Haiku) para menor latencia y costo.')),
    h('div', { class: 'field' }, h('label', {}, 'Tema'), themeSeg));

  modal({
    title: 'Ajustes',
    width: 600,
    body,
    actions: [
      { label: 'Cancelar' },
      {
        label: 'Guardar',
        kind: 'primary',
        onClick: (close) => {
          saveSettings({
            apiKey: keyInput.value.trim(),
            chatModel: chatModel.value,
            completeModel: completeModel.value,
            copilot: copilot.checked,
          });
          close();
          toast('Ajustes guardados', 'success');
        },
      },
    ],
  });
  if (!config.hasServerKey && !settings.apiKey) keyInput.focus();
}
