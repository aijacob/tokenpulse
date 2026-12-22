// Every message that reaches the service worker is checked here before anything acts on it.
//
// Content scripts run inside web pages, and the page itself can feed them anything through
// postMessage. So a message from a content script is treated as untrusted input: it must come
// from TokenPulse itself, from a tab on a site the person enabled, and match the exact shape below.
// Anything else is dropped without a reply.

import { providerForUrl, PROVIDER_IDS } from '../lib/providers.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const MODEL = /^[A-Za-z0-9._:-]{1,80}$/;
const MAX_TEXT = 400_000;

const str = (max) => (v) => typeof v === 'string' && v.length <= max;
const opt = (check) => (v) => v === undefined || v === null || check(v);
const oneOf = (...vals) => (v) => vals.includes(v);
const bool = (v) => typeof v === 'boolean';
const num = (min, max) => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const re = (r) => (v) => typeof v === 'string' && r.test(v);
const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// Messages content scripts may send.
const FROM_PAGE = {
  'hr:hello': { orgId: opt(re(UUID)), conversationId: opt(re(CHAT_ID)), title: opt(str(200)), visible: bool },
  'hr:tick': { orgId: opt(re(UUID)), conversationId: opt(re(CHAT_ID)), title: opt(str(200)), visible: bool },
  'hr:turn-start': { orgId: opt(re(UUID)), conversationId: opt(re(CHAT_ID)), title: opt(str(200)), visible: bool },
  'hr:turn-end': { orgId: opt(re(UUID)), conversationId: opt(re(CHAT_ID)), title: opt(str(200)), visible: bool },
  'tok:count': {
    chatId: opt(re(CHAT_ID)), title: opt(str(200)), role: oneOf('user', 'assistant'),
    text: str(MAX_TEXT), ordinal: num(0, 100000), activity: bool, replaces: opt(num(0, 1e9)),
  },
  'tok:context': { chatId: opt(re(CHAT_ID)), title: opt(str(200)), tokens: num(0, 1e9), messages: num(0, 1e6) },
  'hr:context': { orgId: opt(re(UUID)), conversationId: re(UUID) },
  'tok:draft': { text: str(MAX_TEXT) },
  'grok:limits': { model: re(MODEL), kind: opt(re(MODEL)), data: obj },
  'grok:model': { model: re(MODEL) },
  'chatgpt:init': { data: obj },
  'chatgpt:codex': { data: obj },
  'tp:reading': { found: num(0, 100000), onChat: bool },
  'tp:pill-pos': { x: num(0, 20000), y: num(0, 20000) },
  'tp:open': { what: oneOf('dashboard', 'settings') },
  'tp:side-collapse': { collapsed: bool },
  'tp:transfer': { to: (v) => PROVIDER_IDS.includes(v), text: str(MAX_TEXT), task: opt(str(120)) },
  'tp:return': { text: str(MAX_TEXT) },
  'tp:pending': {},
  'tp:strings': {},
  'tp:hello': {},
  'tp:prefs': { placement: opt(oneOf('composer', 'floating')), show: opt(bool), topMeter: opt(bool) },
};

// Messages TokenPulse's own pages may send. They carry no web content.
const FROM_EXTENSION = new Set([
  'ui:state', 'ui:refresh', 'ui:switch-org', 'ui:settings', 'ui:set-settings', 'ui:enable', 'ui:disable',
  'ui:clear', 'ui:export', 'ui:dashboard', 'ui:open-side-panel', 'ui:agents-check', 'ui:transfer',
]);

function check(shape, msg) {
  for (const [k, test] of Object.entries(shape)) {
    if (!test(msg[k])) return `bad field ${k}`;
  }
  for (const k of Object.keys(msg)) {
    if (k !== 'type' && !Object.hasOwn(shape, k)) return `unexpected field ${k}`;
  }
  return null;
}

// Returns { ok, kind: 'page'|'extension', provider } or { ok: false, reason }.
export function vet(msg, sender, enabled) {
  if (!sender || sender.id !== chrome.runtime.id) return { ok: false, reason: 'foreign sender' };
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return { ok: false, reason: 'no type' };

  // chrome-extension://<id> in Chromium browsers, moz-extension://<uuid> in Firefox.
  const extOrigin = chrome.runtime.getURL('').replace(/\/$/, '');
  // TokenPulse's own pages (popup, side panel, settings, dashboard) have the extension's URL.
  // Content scripts carry the URL of the web page they run in, so they can never match this.
  if (typeof sender.url === 'string' && sender.url.startsWith(extOrigin + '/')) {
    return FROM_EXTENSION.has(msg.type) ? { ok: true, kind: 'extension' } : { ok: false, reason: 'unknown ui message' };
  }

  // A content script: must be the top frame of a tab on an enabled AI site.
  if (!sender.tab || sender.frameId !== 0) return { ok: false, reason: 'not a top frame' };
  const provider = providerForUrl(sender.url || sender.tab.url || '');
  if (!provider || !enabled.includes(provider.id)) return { ok: false, reason: 'site not enabled', off: !!provider };
  // Own names only: a plain lookup would also find 'constructor' and the like on every object.
  const shape = Object.hasOwn(FROM_PAGE, msg.type) ? FROM_PAGE[msg.type] : null;
  if (!shape) return { ok: false, reason: 'unknown page message' };
  if (msg.type.startsWith('hr:') && provider.id !== 'claude') return { ok: false, reason: 'claude only' };
  if (msg.type.startsWith('grok:') && provider.id !== 'grok') return { ok: false, reason: 'grok only' };
  if (msg.type.startsWith('chatgpt:') && provider.id !== 'chatgpt') return { ok: false, reason: 'chatgpt only' };
  const err = check(shape, msg);
  if (err) return { ok: false, reason: err };
  return { ok: true, kind: 'page', provider: provider.id, tabId: sender.tab.id };
}

export const isProvider = (id) => PROVIDER_IDS.includes(id);
