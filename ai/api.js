// Server API client and AI settings.

import { store } from './util.js';
import { t, translateMessage } from './i18n.js';

export const config = JSON.parse(document.getElementById('pma-config').textContent);

const DEFAULT_SETTINGS = {
  chatModel: '',
  completeModel: '',
  copilot: true,
  pageSize: 200,
};

export const settings = { ...DEFAULT_SETTINGS, ...(store('settings') || {}) };
// The key is configured only on the server; forget keys saved in the browser by older versions.
if ('apiKey' in settings) {
  delete settings.apiKey;
  store('settings', settings);
}

export function saveSettings(changes) {
  Object.assign(settings, changes);
  store('settings', settings);
}

export function hasApiKey() {
  return config.hasServerKey;
}

export const AI_DISABLED = t('La IA no está habilitada en este servidor. Pídele al administrador que configure la API key de Claude.');

/**
 * Picks sensible default models from the list returned by Anthropic (newest first).
 */
export function pickModels(models) {
  if (!models.length) return;
  const find = (re) => models.find((m) => re.test(m));
  const changes = {};
  if (!models.includes(settings.chatModel)) changes.chatModel = find(/sonnet/) || find(/opus/) || models[0];
  if (!models.includes(settings.completeModel)) changes.completeModel = find(/haiku/) || changes.chatModel || settings.chatModel;
  if (Object.keys(changes).length) saveSettings(changes);
}

export function aiParams(kind) {
  return {
    model: kind === 'complete' ? settings.completeModel || settings.chatModel : settings.chatModel,
  };
}

export async function api(action, payload = {}, { signal } = {}) {
  const body = new URLSearchParams({ token: config.token, action, payload: JSON.stringify(payload) });
  const response = await fetch(config.apiUrl, { method: 'POST', body, signal, credentials: 'same-origin' });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    if (text.includes('login_form') || text.includes('pma_username')) {
      location.reload();
      throw new Error(t('La sesión expiró.'));
    }
    throw new Error(t('Respuesta inesperada del servidor (HTTP {status}).', { status: response.status }));
  }
  if (!('ok' in json)) {
    location.reload();
    throw new Error(t('La sesión expiró.'));
  }
  if (!json.ok) throw new Error(translateMessage(json.error) || t('Error desconocido'));
  return json.data;
}
