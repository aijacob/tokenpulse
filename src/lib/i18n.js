// Translations for TokenPulse's pages and service worker. The English text is the key, gettext
// style: tr('Resets $1', time) looks up 'Resets $1' in the chosen language's table in
// src/i18n/<code>.json and falls back to the English when a string has no translation yet.
// $1 to $9 are filled from the arguments. Content scripts get the same table from the service
// worker ('tp:strings'), since they cannot read extension files directly.

export const LANGUAGES = [
  ['en', 'English'],
  ['ar', 'العربية'],
  ['hi', 'हिन्दी'],
  ['es', 'Español'],
  ['fr', 'Français'],
  ['de', 'Deutsch'],
  ['pt_BR', 'Português (Brasil)'],
  ['ja', '日本語'],
  ['ko', '한국어'],
  ['zh_CN', '简体中文'],
  ['ru', 'Русский'],
  ['tr', 'Türkçe'],
  ['id', 'Bahasa Indonesia'],
];
export const CODES = LANGUAGES.map(([c]) => c);
const RTL = new Set(['ar']);

let table = {};
let current = 'en';
const cache = new Map();

// 'auto' follows the browser's own language, matched by full tag first (pt-BR), then by the
// language alone (pt, zh), then English.
export function resolveLanguage(setting) {
  if (setting && setting !== 'auto' && CODES.includes(setting)) return setting;
  let ui = 'en';
  try { ui = (globalThis.chrome?.i18n?.getUILanguage?.() || globalThis.navigator?.language || 'en'); } catch { /* default */ }
  const tag = ui.replace('-', '_');
  if (CODES.includes(tag)) return tag;
  const base = tag.split('_')[0].toLowerCase();
  return CODES.find((c) => c.split('_')[0] === base) || 'en';
}

export const dirOf = (code) => (RTL.has(code) ? 'rtl' : 'ltr');
export const lang = () => current;
// A short weekday name in the current language: 0 is Sunday, as in Date.getDay().
export const weekday = (d) => new Date(Date.UTC(2023, 0, 1 + d)).toLocaleDateString(locale(), { weekday: 'short', timeZone: 'UTC' });
export const dir = () => dirOf(current);
// A BCP 47 tag for Intl formatting: pt_BR -> pt-BR.
export const locale = () => (current === 'ar' ? 'ar-u-nu-latn' : current.replace('_', '-'));

export async function tableFor(code) {
  if (code === 'en') return {};
  if (cache.has(code)) return cache.get(code);
  let t = {};
  try {
    const res = await fetch(chrome.runtime.getURL(`src/i18n/${code}.json`));
    if (res.ok) t = await res.json();
  } catch { /* fall back to English */ }
  cache.set(code, t);
  return t;
}

export async function loadLanguage(setting) {
  const code = resolveLanguage(setting);
  table = await tableFor(code);
  current = code;
  return { lang: code, dir: dirOf(code), table };
}

const fill = (s, args) => (args.length ? s.replace(/\$(\d)/g, (m, i) => String(args[i - 1] ?? '')) : s);
export function tr(text, ...args) {
  const s = table[text];
  return fill(typeof s === 'string' && s ? s : text, args);
}

// A count with a noun. `one` is the English for 1 and `other` for any other count, with $1 the
// count. A language whose plural forms differ (Arabic, Russian) translates `other` as an object
// keyed by Intl.PluralRules categories: { one, two, few, many, other }.
export function trn(n, one, other, ...rest) {
  const s = table[other];
  if (s && typeof s === 'object') {
    let cat = 'other';
    try { cat = new Intl.PluralRules(locale()).select(n); } catch { /* other */ }
    return fill(s[cat] || s.other || other, [n, ...rest]);
  }
  return n === 1 ? fill((table[one] || one), [n, ...rest]) : fill((typeof s === 'string' && s) || other, [n, ...rest]);
}

// "A, B and C" in the person's language.
export function listOf(items) {
  const list = items.filter(Boolean).map(String);
  try { return new Intl.ListFormat(locale(), { type: 'conjunction' }).format(list); } catch { return list.join(', '); }
}

// Pages: language and direction on <html>, then the static text marked in the HTML.
export function applyDocument(doc = document) {
  doc.documentElement.lang = current.replace('_', '-');
  doc.documentElement.dir = dir();
  for (const el of doc.querySelectorAll('[data-i18n]')) {
    if (!el.dataset.i18nSource) el.dataset.i18nSource = el.textContent.trim();
    el.textContent = tr(el.dataset.i18nSource);
  }
  for (const el of doc.querySelectorAll('[data-i18n-title]')) {
    if (!el.dataset.i18nTitleSource) el.dataset.i18nTitleSource = el.getAttribute('title') || '';
    el.setAttribute('title', tr(el.dataset.i18nTitleSource));
  }
  for (const el of doc.querySelectorAll('[data-i18n-label]')) {
    if (!el.dataset.i18nLabelSource) el.dataset.i18nLabelSource = el.getAttribute('aria-label') || '';
    el.setAttribute('aria-label', tr(el.dataset.i18nLabelSource));
  }
  if (!doc.documentElement.dataset.titleSource) doc.documentElement.dataset.titleSource = doc.title;
  doc.title = tr(doc.documentElement.dataset.titleSource);
}
export const N_ = (s) => s; // marks a string for translation where it is defined; tr() it where it is shown
