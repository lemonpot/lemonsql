// Settings dialog: AI models, autocomplete, theme and language.

import { api, config, settings, saveSettings } from './api.js';
import { h, icon, modal, store, toast } from './util.js';
import { t, lang, LANGS, setLang } from './i18n.js';

function choose(models, current, pattern) {
  if (models.includes(current)) return current;
  return models.find((m) => pattern.test(m)) || models[0] || current;
}

function fillSelect(select, models, value) {
  const list = models.includes(value) || !value ? models : [value, ...models];
  select.replaceChildren(...list.map((m) => h('option', { value: m, selected: m === value }, m)));
  if (!list.length) select.append(h('option', { value: '' }, config.hasServerKey ? t('Prueba la conexión para cargar los modelos') : t('IA no habilitada')));
}

export function openSettings(app) {
  let models = store('models') || [];
  const status = h('span');
  const chatModel = h('select', { class: 'input' });
  const completeModel = h('select', { class: 'input' });
  fillSelect(chatModel, models, settings.chatModel);
  fillSelect(completeModel, models, settings.completeModel);
  const copilot = h('input', { type: 'checkbox' });
  copilot.checked = settings.copilot;
  const currentTheme = localStorage.getItem('pmaai.theme') || 'system';
  const themeSeg = h('div', { class: 'seg' }, [['light', 'sun', t('Claro')], ['dark', 'moon', t('Oscuro')], ['system', 'settings', t('Sistema')]].map(([value, iconName, label]) => h('button', {
    type: 'button',
    class: value === currentTheme ? 'active' : '',
    html: icon(iconName) + label,
    onclick: (e) => {
      themeSeg.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      e.currentTarget.classList.add('active');
      app.setTheme(value);
    },
  })));

  let newLang = lang;
  const langSeg = h('div', { class: 'seg' }, Object.entries(LANGS).map(([code, label]) => h('button', {
    type: 'button',
    class: code === lang ? 'active' : '',
    onclick: (e) => {
      langSeg.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      e.currentTarget.classList.add('active');
      newLang = code;
    },
  }, label)));

  async function test() {
    status.innerHTML = '<span class="spinner"></span>';
    try {
      models = await api('models');
      store('models', models);
      fillSelect(chatModel, models, choose(models, chatModel.value, /sonnet/));
      fillSelect(completeModel, models, choose(models, completeModel.value, /haiku/));
      status.innerHTML = `<span class="badge ok">${icon('check')}${t('Conectado · {count} modelos', { count: models.length })}</span>`;
    } catch (error) {
      status.innerHTML = '';
      status.append(h('span', { class: 'badge err', html: icon('alert') }, error.message));
    }
  }

  const keyField = config.hasServerKey
    ? h('div', { class: 'field' },
      h('label', {}, t('API key de Claude')),
      h('div', { class: 'field-row' }, h('span', { class: 'badge ok', html: `${icon('key')}${t('Configurada en el servidor')}` }), h('button', { type: 'button', class: 'btn btn-sm', onclick: test }, t('Probar conexión')), status),
      h('div', { class: 'help' }, t("El administrador definió $cfg['AiApiKey'] en config.inc.php.")))
    : h('div', { class: 'field' },
      h('label', {}, t('API key de Claude')),
      h('div', { class: 'field-row' }, h('span', { class: 'badge err', html: `${icon('alert')}${t('IA no habilitada')}` })),
      h('div', { class: 'help' }, t("Solo el administrador puede habilitarla, definiendo $cfg['AiApiKey'] en config.inc.php.")));

  const body = h('div', {},
    keyField,
    h('div', { class: 'field-grid' },
      h('div', { class: 'field' }, h('label', {}, t('Modelo para chat y generación')), chatModel),
      h('div', { class: 'field' }, h('label', {}, t('Modelo para autocompletado')), completeModel)),
    h('div', { class: 'field' },
      h('label', { class: 'switch' }, copilot, h('span', {}, t('Autocompletado IA mientras escribes'))),
      h('div', { class: 'help' }, t('Sugiere el resto de la consulta en gris; Tab acepta. Usa un modelo rápido (Haiku) para menor latencia y costo.'))),
    h('div', { class: 'field-grid' },
      h('div', { class: 'field' }, h('label', {}, t('Tema')), themeSeg),
      h('div', { class: 'field' }, h('label', {}, t('Idioma')), langSeg)));

  modal({
    title: t('Ajustes'),
    width: 600,
    body,
    actions: [
      { label: t('Cancelar') },
      {
        label: t('Guardar'),
        kind: 'primary',
        onClick: (close) => {
          saveSettings({
            chatModel: chatModel.value,
            completeModel: completeModel.value,
            copilot: copilot.checked,
          });
          close();
          if (newLang !== lang) setLang(newLang);
          else toast(t('Ajustes guardados'), 'success');
        },
      },
    ],
  });
}
