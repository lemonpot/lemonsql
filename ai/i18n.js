// Interface language. The Spanish texts in the code are the keys; each lang-*.js dictionary translates
// them, and a missing entry simply shows the Spanish text.

import en from './lang-en.js';
import { serverMessages as enServer } from './lang-en.js';

export const LANGS = { es: 'Español', en: 'English' };
const DICTS = { en: { texts: en, server: enServer } };

function pickLang() {
  const saved = localStorage.getItem('pmaai.lang');
  if (LANGS[saved]) return saved;
  return /^es\b/i.test(navigator.language || '') ? 'es' : 'en';
}

export const lang = pickLang();
export const locale = lang;
const dict = DICTS[lang] || { texts: {}, server: {} };
document.documentElement.lang = lang;

export function setLang(code) {
  localStorage.setItem('pmaai.lang', code);
  location.reload();
}

/**
 * t('Eliminado: {name}', { name }) → translated text with the placeholders filled in.
 */
export function t(text, params) {
  const out = dict.texts[text] ?? text;
  return params ? out.replace(/\{(\w+)\}/g, (match, key) => (key in params ? String(params[key]) : match)) : out;
}

const serverPatterns = Object.entries(dict.server).map(([pattern, translation]) => [
  new RegExp('^' + pattern.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{0\}/, '([\\s\\S]*)').replace(/[{}]/g, '\\$&') + '$'),
  translation,
]);

/**
 * Translates a message produced by the PHP side (fixed text, or fixed text plus a detail such as a name).
 */
export function translateMessage(message) {
  if (typeof message !== 'string' || lang === 'es') return message;
  if (dict.texts[message]) return dict.texts[message];
  for (const [regex, translation] of serverPatterns) {
    const match = message.match(regex);
    if (match) return translation.replace('{0}', match[1] ?? '');
  }
  return message;
}

/**
 * Translates the static texts of the page template (text, title, placeholder).
 */
export function localizePage(root) {
  if (lang === 'es') return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.trim();
    if (text && dict.texts[text]) node.nodeValue = node.nodeValue.replace(text, dict.texts[text]);
  }
  root.querySelectorAll('[title], [placeholder]').forEach((el) => {
    for (const attr of ['title', 'placeholder']) {
      const value = el.getAttribute(attr);
      if (value && dict.texts[value]) el.setAttribute(attr, dict.texts[value]);
    }
  });
}
