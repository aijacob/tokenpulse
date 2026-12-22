// Requests to AI sites. TokenPulse only ever calls the handful of read-only endpoints listed in
// ALLOWED below, and the content script checks the same list again before making any request.

import { byId } from '../lib/providers.js';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const ALLOWED = {
  claude: [
    { method: 'GET', path: new RegExp('^/api/organizations$') },
    { method: 'GET', path: new RegExp(`^/api/organizations/${UUID}/usage\\?pace=1$`) },
    { method: 'GET', path: new RegExp(`^/api/organizations/${UUID}/prepaid/credits$`) },
    // The open chat and its project, to count what Claude reads each turn (counted, never stored).
    { method: 'GET', path: new RegExp(`^/api/organizations/${UUID}/chat_conversations/${UUID}\\?tree=True&rendering_mode=messages&render_all_tools=true$`) },
    { method: 'GET', path: new RegExp(`^/api/organizations/${UUID}/projects/${UUID}$`) },
    { method: 'GET', path: new RegExp(`^/api/organizations/${UUID}/projects/${UUID}/docs$`) },
  ],
  grok: [
    { method: 'POST', path: /^\/rest\/rate-limits$/ },
  ],
  // Cursor's dashboard, for the signed-in person's own plan usage (see cursor.js).
  cursor: [
    { method: 'POST', path: /^\/api\/dashboard\/get-current-period-usage$/ },
    { method: 'GET', path: /^\/api\/usage-summary$/ },
    { method: 'POST', path: /^\/api\/dashboard\/get-sand-usage-status$/ },
  ],
};

// A site that is turned off gets no requests at all, whatever part of TokenPulse asks.
let isOn = async () => false;
export function setGate(fn) { isOn = fn; }

export function allowed(provider, method, path) {
  return (ALLOWED[provider] || []).some((r) => r.method === method && r.path.test(path));
}

async function tabsFor(provider) {
  const p = byId(provider);
  if (!p) return [];
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: p.matches }); } catch { return []; }
  return tabs
    .filter((t) => !t.discarded && t.status !== 'unloaded')
    .sort((a, b) => (b.active - a.active) || ((b.lastAccessed || 0) - (a.lastAccessed || 0)));
}

export async function hasTab(provider) {
  return (await tabsFor(provider)).length > 0;
}

// Make requests through an open tab of that site, using the page's own sign-in.
// Each request: { method, path, body? }. Returns { [path]: { status, json } }.
export async function viaTab(provider, requests) {
  const ok = requests.filter((r) => allowed(provider, r.method, r.path));
  if (!ok.length || !(await isOn(provider))) return null;
  for (const tab of await tabsFor(provider)) {
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'tp:fetch', requests: ok }, { frameId: 0 });
      if (res && typeof res === 'object' && Object.values(res).some((r) => r && r.status)) return res;
    } catch { /* that tab has no TokenPulse script yet */ }
  }
  return null;
}

// With no tab open, Claude's usage can still be read directly with the browser's session.
export async function direct(provider, requests) {
  const site = provider === 'claude' ? 'https://claude.ai' : null;
  if (!site || !(await isOn(provider))) return null;
  const out = {};
  for (const r of requests) {
    if (!allowed(provider, r.method, r.path)) continue;
    try {
      const res = await fetch(site + r.path, {
        method: r.method,
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: r.body ? JSON.stringify(r.body) : undefined,
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      const type = res.headers.get('content-type') || '';
      out[r.path] = { status: res.status, json: res.ok && type.includes('json') ? await res.json().catch(() => null) : null };
    } catch {
      out[r.path] = { status: 0, json: null };
    }
  }
  return out;
}

export async function request(provider, requests) {
  return (await viaTab(provider, requests)) || (await direct(provider, requests)) || {};
}
