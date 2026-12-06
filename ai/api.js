// Server API client and AI settings.

import { store } from './util.js';

export const config = JSON.parse(document.getElementById('pma-config').textContent);

const DEFAULT_SETTINGS = {
  apiKey: '',
  chatModel: '',
  completeModel: '',
  copilot: true,
  pageSize: 200,
};

export const settings = { ...DEFAULT_SETTINGS, ...(store('settings') || {}) };

export function saveSettings(changes) {
  Object.assign(settings, changes);
  store('settings', settings);
}

export function hasApiKey() {
  return config.hasServerKey || settings.apiKey !== '';
}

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
    apiKey: settings.apiKey,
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
      throw new Error('La sesión expiró.');
    }
    throw new Error(`Respuesta inesperada del servidor (HTTP ${response.status}).`);
  }
  if (!('ok' in json)) {
    location.reload();
    throw new Error('La sesión expiró.');
  }
  if (!json.ok) throw new Error(json.error || 'Error desconocido');
  return json.data;
}
