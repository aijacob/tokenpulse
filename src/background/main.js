// TokenPulse service worker: routing, sites, alarms, badge and the on-page pill.

import * as db from './db.js';
import { popupOnToolbarClick } from '../lib/sidepanel.js';
import * as claude from './claude.js';
import { recordGrok, noteGrokModel, refreshGrok, recordChatGPT } from './quotas.js';
import { refreshCursor } from './cursor.js';
import * as agents from './agents.js';
import * as status from './status.js';
import { countMessage, setContext, prune, totalsFor, sum, localDay } from './tokens.js';
import { fire } from './notify.js';
import { setGate } from './net.js';
import { vet } from './validate.js';
import { claudeContext } from './context.js';
import { loadLanguage, tableFor, resolveLanguage, dirOf, tr, N_, locale } from '../lib/i18n.js';
import * as transfer from './transfer.js';
import { countTokens } from '../lib/count.js';
import { priceFor } from '../lib/prices.js';
import { normalize } from '../lib/settings.js';
import { PROVIDERS, PROVIDER_IDS, byId, chatUrl } from '../lib/providers.js';
import { primaryLimit, findLimit, elapsedPct, level, burnRate, projectFull, HOUR, WEEK, limitName } from '../lib/usage.js';
import { paceStatus, budgetPace, dayElapsed } from '../lib/pace.js';
import { peakNow } from '../lib/peak.js';

// Sites whose pages need the small page-world hook (to see replies finish, or a site's own quota answers).
const NEEDS_HOOK = new Set(['claude', 'grok', 'chatgpt']);

// ---------- settings ----------

let settingsCache = null;
// Every caller gets settings through here, so notifications and labels built in the service
// worker are in the chosen language by the time they are used.
let langFor = null;
async function getSettings() {
  if (!settingsCache) settingsCache = normalize(await db.get('settings'));
  if (langFor !== settingsCache.language) { langFor = settingsCache.language; await loadLanguage(settingsCache.language); }
  return settingsCache;
}
async function saveSettings(next) {
  settingsCache = normalize(next);
  await db.set({ settings: settingsCache });
  if (langFor !== settingsCache.language) { langFor = settingsCache.language; await loadLanguage(settingsCache.language); }
  return settingsCache;
}

// ---------- which sites are on ----------

// A site is on when the person granted TokenPulse access to it. Nothing else counts.
// Every AI is on from install (its sites are in the manifest); the ones the person turns off are
// kept in 'sites:off'. A site the person blocks in Chrome's own menu counts as off too.
async function enabledProviders() {
  const [{ origins = [] }, off] = await Promise.all([chrome.permissions.getAll(), db.get('sites:off')]);
  const skip = new Set(Array.isArray(off) ? off : []);
  return PROVIDERS.filter((p) => !skip.has(p.id) && p.matches.every((m) => origins.includes(m))).map((p) => p.id);
}

setGate(async (id) => (await enabledProviders()).includes(id));

function setOff(id, isOff) {
  return db.update('sites:off', (list) => {
    const off = new Set(Array.isArray(list) ? list : []);
    if (isOff) off.add(id); else off.delete(id);
    return [...off];
  }, []);
}

// Registration changes run one at a time. Enabling a site from the settings page also fires
// chrome.permissions.onAdded, and two overlapping registrations used to fail with
// "Duplicate script ID".
let regQueue = Promise.resolve();
function serial(fn) {
  const run = regQueue.then(fn, fn);
  regQueue = run.catch(() => {});
  return run;
}

function registerProvider(id) { return serial(() => registerNow(id)); }
function unregisterProvider(id) { return serial(() => unregisterNow(id)); }
function syncRegistrations() { return serial(syncNow); }

async function registerNow(id) {
  const p = byId(id);
  if (!p) return;
  const scripts = [];
  if (NEEDS_HOOK.has(id)) {
    scripts.push({ id: `tp-${id}-hook`, matches: p.matches, js: ['src/content/page-hook.js'], runAt: 'document_start', world: 'MAIN', allFrames: false, persistAcrossSessions: true });
  }
  scripts.push({ id: `tp-${id}`, matches: p.matches, js: ['src/content/adapters.js', 'src/content/content.js'], runAt: 'document_idle', allFrames: false, persistAcrossSessions: true });
  const ids = scripts.map((s) => s.id);
  await unregisterIds(ids);
  try {
    await chrome.scripting.registerContentScripts(scripts);
  } catch (e) {
    // Registered by another part of Chrome in the meantime: replace it once.
    if (!/Duplicate script ID/i.test(String(e?.message || e))) throw e;
    await unregisterIds(ids);
    await chrome.scripting.registerContentScripts(scripts);
  }

  await injectOpenTabs(id);
}

// Start working in tabs that are already open, without a reload: after an AI is turned on, and
// after TokenPulse reloads or updates, when the copy in an open tab can no longer reach it. A tab
// whose copy still answers is left alone, so a page never runs two.
async function injectOpenTabs(id) {
  const p = byId(id);
  if (!p) return;
  for (const tab of await chrome.tabs.query({ url: p.matches })) {
    const live = await Promise.race([
      chrome.tabs.sendMessage(tab.id, { type: 'tp:ping' }, { frameId: 0 }).then((r) => r === 'pong', () => false),
      new Promise((r) => setTimeout(() => r(false), 1000)),
    ]);
    if (live) continue;
    try {
      if (NEEDS_HOOK.has(id)) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/content/page-hook.js'], world: 'MAIN' });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/content/adapters.js', 'src/content/content.js'] });
    } catch { /* tab may be closing or not yet loaded */ }
  }
}

async function unregisterIds(ids) {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) }).catch(() => {});
}

function unregisterNow(id) { return unregisterIds([`tp-${id}-hook`, `tp-${id}`]); }

// Keep registrations matching permissions, e.g. after the person removes access in Chrome's menu.
async function syncNow() {
  const on = await enabledProviders();
  for (const p of PROVIDERS) {
    try {
      if (on.includes(p.id)) {
        const want = NEEDS_HOOK.has(p.id) ? [`tp-${p.id}`, `tp-${p.id}-hook`] : [`tp-${p.id}`];
        const reg = await chrome.scripting.getRegisteredContentScripts({ ids: want });
        if (reg.length < want.length) await registerNow(p.id);
      } else {
        await unregisterNow(p.id);
      }
    } catch (e) { noteError('register ' + p.id, e); }
  }
  return on;
}

chrome.permissions.onRemoved.addListener(() => { safely(async () => { await syncRegistrations(); changed(); }); });
chrome.permissions.onAdded.addListener(() => { safely(async () => { await syncRegistrations(); changed(); }); });

// ---------- state for the interface ----------

async function fullState() {
  const [settings, enabled, c, v, ag] = await Promise.all([
    getSettings(), enabledProviders(), claude.snapshot(),
    db.getMany(['grok:limits', 'chatgpt:limits', 'cursor:usage', 'origin:kimi', 'tok:hours', 'tok:chats', 'reading', 'status']),
    agents.snapshot(),
  ]);
  return {
    now: Date.now(),
    settings,
    enabled,
    claude: c,
    grok: v['grok:limits'] || { models: {} },
    chatgpt: v['chatgpt:limits'] || null,
    cursor: v['cursor:usage'] || null,
    kimiOrigin: v['origin:kimi'] || null,
    hours: v['tok:hours'] || {},
    chats: v['tok:chats'] || {},
    reading: v.reading || {},
    status: v.status || null,
    agents: ag,
  };
}

function round(n) { return Math.round(n * 10) / 10; }

// What the pill on one site shows. Computed here so the content script needs no logic or storage.
async function pillState(provider) {
  const s = await getSettings();
  const state = { provider, lang: resolveLanguage(s.language), privacy: s.privacy, longChatAt: s.notify.longChat.on ? s.notify.longChat.at : null, pill: { ...s.pill }, theme: s.theme, numbers: s.numbers, limits: [], peak: null, today: null, budget: null, context: byId(provider)?.context || null };
  const now = Date.now();

  if (provider === 'claude') {
    const c = await claude.snapshot();
    const u = c.usage;
    for (const key of ['session', 'weekly']) {
      const l = key === 'weekly' ? weeklyLimit(u) : findLimit(u, key);
      if (!l) continue;
      const e = elapsedPct(l, now);
      const serverPace = key === 'weekly' && l.key === 'weekly' && u.pace?.state ? { heads_up: 'ahead', limit_hit: 'done', on_track: 'ontrack' }[u.pace.state] : null;
      state.limits.push({ label: key === 'session' ? N_('Session') : N_('Week'), title: l.label, percent: round(l.percent), elapsed: e, resetsAt: l.resetsAt, pace: serverPace || paceStatus(l.percent, e), level: level(l, u, now) });
    }
    // The current session in detail, for the bar at the top of each chat.
    const ses = findLimit(u, 'session');
    if (ses) {
      const pts = (c.hist || []).filter((h) => Number.isFinite(h.session)).map((h) => ({ t: h.t, v: h.session }));
      pts.push({ t: u.fetchedAt || now, v: ses.percent });
      const rate = burnRate(pts, now);
      const full = projectFull(ses, rate, now);
      const start = ses.resetsAt ? ses.resetsAt - 5 * HOUR : null;
      let tokens = null;
      if (start && start < now) {
        const hrs = await db.get('tok:hours', {});
        const from = new Date(start); from.setMinutes(0, 0, 0);
        const fromKey = `${localDay(from.getTime())}T${String(from.getHours()).padStart(2, '0')}`;
        tokens = 0;
        for (const [k, r] of Object.entries(hrs)) {
          const [hk, prov] = k.split('|');
          if (prov === 'claude' && hk >= fromKey) tokens += (r.in || 0) + (r.out || 0);
        }
        state.session = { percent: round(ses.percent), resetsAt: ses.resetsAt, ratePerHour: rate, fullAt: full?.beforeReset ? full.at : null, tokens, since: from.getTime() };
      } else state.session = { percent: round(ses.percent), resetsAt: ses.resetsAt, ratePerHour: rate, fullAt: full?.beforeReset ? full.at : null, tokens: null, since: null };
      const last = [...(c.turns || [])].reverse().find((t) => t.measured && Number.isFinite(t.session));
      if (last) state.session.lastReply = { session: last.session, weekly: last.weekly, at: last.t };
      // Replies left: what is left of the session divided by what your recent replies in this
      // session cost. Only replies TokenPulse saw start and end count, and at least two are needed.
      if (start) {
        const recent = (c.turns || []).filter((t) => t.measured && t.t >= start && t.session > 0).slice(-8);
        if (recent.length >= 2 && ses.percent < 100) {
          const avg = recent.reduce((a, t) => a + t.session, 0) / recent.length;
          state.session.repliesLeft = { n: Math.max(0, Math.floor((100 - ses.percent) / avg)), avg: round(avg), from: recent.length };
        }
      }
    }
    // Every limit, for the bar in the message box and the section in the left panel.
    const sp = u?.pace?.state ? { heads_up: 'ahead', limit_hit: 'done', on_track: 'ontrack' }[u.pace.state] : null;
    state.all = (u?.limits || []).map((l) => {
      const e = elapsedPct(l, now);
      return { key: l.key, label: l.label, percent: round(l.percent), resetsAt: l.resetsAt, elapsed: e, pace: (l.key === 'weekly' && sp) || paceStatus(l.percent, e), level: level(l, u, now) };
    });
    if (s.peak.enabled && findLimit(u, 'session')) {
      const p = peakNow(s.peak, now);
      state.peak = { active: p.active, end: p.end, next: p.next?.start || null };
    }
  } else if (provider === 'grok') {
    const g = await db.get('grok:limits', { models: {} });
    const m = Object.values(g.models).filter((x) => x.entries?.length).sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0))[0];
    const e = m?.entries?.find((x) => x.total && (!x.resetsAt || x.resetsAt > now));
    if (e) {
      const used = (1 - e.remaining / e.total) * 100;
      const el = e.windowMs && e.resetsAt ? Math.max(0, (1 - (e.resetsAt - now) / e.windowMs) * 100) : null;
      state.limits.push({ label: N_('Queries'), title: tr('$1: $2 of $3 left', m.model, e.remaining, e.total), percent: round(used), elapsed: el, resetsAt: e.resetsAt, pace: paceStatus(used, el), level: used >= 90 ? 'danger' : used >= 75 ? 'warn' : 'ok', remaining: e.remaining, total: e.total });
    }
  } else if (provider === 'cursor') {
    // Cursor's plan usage, read from its dashboard (see cursor.js).
    const c = await db.get('cursor:usage');
    if (c && !c.error) {
      const span = c.start && c.end > c.start ? c.end - c.start : null;
      const el = span && now < c.end ? Math.max(0, Math.min(100, ((now - c.start) / span) * 100)) : null;
      const lv = (p) => (p >= 90 ? 'danger' : p >= 75 ? 'warn' : 'ok');
      if (c.total !== null && !c.noIncluded && !c.unlimited) state.limits.push({ label: N_('Included'), title: tr('Cursor included usage'), percent: round(c.total), elapsed: el, resetsAt: c.end, pace: paceStatus(c.total, el), level: lv(c.total) });
      if (c.pool) {
        const win = c.pool.start && c.pool.resetsAt > c.pool.start ? c.pool.resetsAt - c.pool.start : null;
        const pe = win && c.pool.resetsAt > now ? Math.max(0, Math.min(100, (1 - (c.pool.resetsAt - now) / win) * 100)) : null;
        state.limits.push({ label: N_('Weekly pool'), title: c.pool.label || tr('Cursor weekly pool'), percent: round(c.pool.percent), elapsed: pe, resetsAt: c.pool.resetsAt, pace: paceStatus(c.pool.percent, pe), level: lv(c.pool.percent) });
      }
    }
  } else if (provider === 'chatgpt') {
    const cg = await db.get('chatgpt:limits');
    const blocked = cg?.items?.find((i) => i.state === 'blocked' && (!i.resetsAt || i.resetsAt > now));
    if (blocked) state.blocked = { label: blocked.label, resetsAt: blocked.resetsAt };
    // What ChatGPT says is left of each feature (Thinking, images, uploads, deep research), as of
    // the last time a ChatGPT page loaded. ChatGPT gives counts left, not totals, so no bars.
    const ORDER = ['reason', 'image_gen', 'file_upload', 'paste_text_to_file', 'deep_research'];
    const rank = (k) => { const r = ORDER.indexOf(k); return r < 0 ? 99 : r; };
    const left = (cg?.items || []).filter((i) => i.state === 'progress' && Number.isFinite(i.remaining) && (!i.resetsAt || i.resetsAt > now))
      .sort((a, b) => rank(a.key) - rank(b.key));
    state.limits = left.map((i) => ({
      label: i.label, title: tr('$1: $2 left', tr(i.label), i.remaining), count: true, remaining: i.remaining, percent: null,
      resetsAt: i.resetsAt, level: i.remaining === 0 ? 'danger' : i.remaining === 1 ? 'warn' : 'ok', pace: null, asOf: cg.at,
    }));
    // Codex shares the ChatGPT account, so its limits belong next to ChatGPT.
    const cx = await db.get('agents:codex');
    state.all = [];
    for (const key of ['primary', 'secondary']) {
      const w = cx?.main?.[key];
      if (!w || !Number.isFinite(w.usedPercent)) continue;
      const name = codexName(w);
      const expired = w.resetsAt && w.resetsAt <= now;
      const used = expired ? 0 : w.usedPercent;
      const win = (w.windowMinutes || 0) * 60000;
      const el = !expired && win && w.resetsAt ? Math.max(0, (1 - (w.resetsAt - now) / win) * 100) : null;
      state.all.push({ key: `codex-${key}`, label: name, percent: round(used), resetsAt: expired ? null : w.resetsAt, elapsed: el, pace: paceStatus(used, el), level: used >= 90 ? 'danger' : used >= 75 ? 'warn' : 'ok' });
    }
    state.all.unshift(...state.limits.map((l) => ({ key: `chatgpt-${l.label}`, ...l })));
  }

  const hours = await db.get('tok:hours', {});
  const by = totalsFor(hours, localDay());
  const mine = by[provider] || { in: 0, out: 0, msgs: 0 };
  state.today = { all: sum(by), site: mine.in + mine.out };
  const elapsed = dayElapsed(new Date(), s.activeHours.start, s.activeHours.end);
  const budget = s.budgets.perProvider[provider]?.daily || s.budgets.daily;
  if (budget) {
    const spent = s.budgets.perProvider[provider]?.daily ? state.today.site : state.today.all;
    state.budget = { ...budgetPace(spent, budget, elapsed), spent, budget };
  }
  return state;
}

let pushTimer = null;
function changed() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(async () => {
    chrome.runtime.sendMessage({ type: 'tp:changed' }).catch(() => {});
    await updateBadge();
    for (const id of await enabledProviders()) {
      const p = byId(id);
      const tabs = await chrome.tabs.query({ url: p.matches }).catch(() => []);
      if (!tabs.length) continue;
      const st = await pillState(id);
      for (const t of tabs) chrome.tabs.sendMessage(t.id, { type: 'tp:state', state: st }, { frameId: 0 }).catch(() => {});
    }
  }, 250);
}

// ---------- badge ----------

const BADGE = { ok: '#1F9D73', warn: '#B87900', danger: '#C2362F', none: '#4B5570', tokens: '#5B4BC4' };

// The all-models weekly limit, or the fullest weekly limit when a plan only has per-model ones.
function weeklyLimit(u) {
  return findLimit(u, 'weekly') || (u?.limits || []).filter((x) => x.key.startsWith('weekly')).sort((a, b) => b.percent - a.percent)[0] || null;
}

let rotateAt = 0;

// "5-hour", "weekly" or "monthly", from the window length Codex itself reports, never assumed.
// "Codex weekly", or "Codex weekly limit" when it stands alone in an alert.
function codexName(w, limit = false) {
  const m = w?.windowMinutes || 0;
  if (m >= 7 * 1440 - 60 && m <= 7 * 1440 + 60) return limit ? tr('Codex weekly limit') : tr('Codex weekly');
  if (m >= 28 * 1440 && m <= 31 * 1440) return limit ? tr('Codex monthly limit') : tr('Codex monthly');
  if (m > 0 && m <= 48 * 60) return limit ? tr('Codex $1-hour limit', Math.round(m / 60)) : tr('Codex $1-hour', Math.round(m / 60));
  if (m > 48 * 60) return limit ? tr('Codex $1-day limit', Math.round(m / 1440)) : tr('Codex $1-day', Math.round(m / 1440));
  return tr('Codex limit');
}

function shortNum(n) {
  if (n < 1000) return String(Math.round(n));
  if (n < 10000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1e6) return `${Math.round(n / 1000)}k`;
  return `${(n / 1e6).toFixed(1)}M`;
}

async function updateBadge() {
  const s = await getSettings();
  const on = await enabledProviders();
  const set = async (text, color, title) => {
    await chrome.action.setBadgeText({ text });
    if (color) await chrome.action.setBadgeBackgroundColor({ color });
    if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
    await chrome.action.setTitle({ title: `TokenPulse${title ? `\n${title}` : ''}` });
  };
  let src = s.badge;
  if (src === 'off') return set('', null, '');
  const c = on.includes('claude') ? await claude.snapshot() : null;
  const u = c?.usage;
  if (src === 'auto') src = u?.limits?.length ? 'claude-tightest-or-session' : 'tokens-today';

  const hours = await db.get('tok:hours', {});
  const today = sum(totalsFor(hours, localDay()));

  if (src.startsWith('claude')) {
    if (!u?.limits?.length) return set(u?.error === 'signed-out' ? '!' : '', BADGE.none, u?.error === 'signed-out' ? tr('Sign in to claude.ai') : tr('No Claude limits yet'));
    let l;
    if (src === 'claude-session') l = findLimit(u, 'session');
    else if (src === 'claude-weekly') l = weeklyLimit(u);
    else if (src === 'claude-tightest') l = u.limits.reduce((a, b) => (b.percent > a.percent ? b : a));
    else l = primaryLimit(u);
    if (!l) return set('', null, '');
    const lines = u.limits.map((x) => `${limitName(x)}: ${Math.round(x.percent)}%`);
    return set(`${Math.round(l.percent)}`, BADGE[level(l, u)], [...lines, tr('Tokens today: $1', today.toLocaleString(locale()))].join('\n'));
  }
  if (src === 'rotate') {
    const list = await rotateItems(u);
    if (!list.length) return set(today ? shortNum(today) : '', BADGE.tokens, tr('Tokens today, all AIs: $1', today.toLocaleString(locale())));
    const it = list[rotateAt % list.length];
    return set(`${it.tag}${Math.round(it.percent)}`, BADGE[it.level], list.map((x) => `${x.name}: ${Math.round(x.percent)}%`).join('\n'));
  }
  if (src === 'grok') {
    const g = await db.get('grok:limits', { models: {} });
    let worst = null;
    for (const m of Object.values(g.models)) for (const e of m.entries || []) {
      if (!e.total || (e.resetsAt && e.resetsAt <= Date.now())) continue;
      const used = (1 - e.remaining / e.total) * 100;
      if (!worst || used > worst.used) worst = { used, m, e };
    }
    if (!worst) return set('', null, 'No Grok quota seen yet');
    return set(`${Math.round(worst.used)}`, worst.used >= 90 ? BADGE.danger : worst.used >= 75 ? BADGE.warn : BADGE.ok, `${worst.m.model}: ${worst.e.remaining} of ${worst.e.total} queries left`);
  }
  if (src === 'codex-primary' || src === 'codex-secondary') {
    const cx = await db.get('agents:codex');
    const w0 = cx?.main?.[src === 'codex-primary' ? 'primary' : 'secondary'];
    const w = w0?.resetsAt && w0.resetsAt <= Date.now() ? { ...w0, usedPercent: 0, resetsAt: null } : w0;
    if (!w) return set('', null, 'No Codex limits yet. Connect coding agents in settings.');
    const lvl = w.usedPercent >= 90 ? 'danger' : w.usedPercent >= 75 || paceStatus(w.usedPercent, agents.windowElapsed(w)) === 'ahead' ? 'warn' : 'ok';
    return set(`${Math.round(w.usedPercent)}`, BADGE[lvl], `Codex ${src === 'codex-primary' ? '5-hour' : 'weekly'} limit: ${Math.round(w.usedPercent)}% used`);
  }
  if (src === 'agents-today') {
    const sm = await db.get('agents:summary');
    const hk = localDay();
    let t = 0;
    for (const a of Object.values(sm?.agents || {})) for (const [k, r] of Object.entries(a.hours || {})) if (k.startsWith(hk)) t += r[0] + r[1];
    return set(t ? shortNum(t) : '', BADGE.tokens, tr('Coding agent tokens today: $1 (input and output, cache not counted)', t.toLocaleString(locale())));
  }
  if (src === 'budget' && s.budgets.daily) {
    const used = (today / s.budgets.daily) * 100;
    return set(`${Math.round(used)}`, used >= 90 ? BADGE.danger : used >= 75 ? BADGE.warn : BADGE.ok, tr('Daily budget: $1 of $2 tokens', today.toLocaleString(locale()), s.budgets.daily.toLocaleString(locale())));
  }
  return set(today ? shortNum(today) : '', BADGE.tokens, tr('Tokens today, all AIs: $1', today.toLocaleString(locale())));
}

// Every limit TokenPulse knows right now, for the badge that takes turns. Tags fit the 4-character badge.
async function rotateItems(u) {
  const out = [];
  const lv = (p) => (p >= 90 ? 'danger' : p >= 75 ? 'warn' : 'ok');
  const ses = findLimit(u, 'session');
  if (ses) out.push({ tag: 'S', name: tr('Claude session'), percent: ses.percent, level: level(ses, u) });
  const wk = weeklyLimit(u);
  if (wk) out.push({ tag: 'W', name: limitName(wk), percent: wk.percent, level: level(wk, u) });
  const cx = await db.get('agents:codex');
  const live = (w) => (w?.resetsAt && w.resetsAt <= Date.now() ? 0 : w?.usedPercent);
  if (cx?.main?.primary) out.push({ tag: 'C', name: codexName(cx.main.primary), percent: live(cx.main.primary), level: lv(live(cx.main.primary)) });
  if (cx?.main?.secondary) out.push({ tag: 'CW', name: codexName(cx.main.secondary), percent: live(cx.main.secondary), level: lv(live(cx.main.secondary)) });
  const g = await db.get('grok:limits', { models: {} });
  let worst = null;
  for (const m of Object.values(g.models)) for (const e of m.entries || []) if (e.total && (!e.resetsAt || e.resetsAt > Date.now())) {
    const used = (1 - e.remaining / e.total) * 100;
    if (!worst || used > worst) worst = used;
  }
  if (worst !== null) out.push({ tag: 'G', name: tr('Grok queries'), percent: worst, level: lv(worst) });
  return out.filter((x) => Number.isFinite(x.percent));
}

// ---------- allowance that will go unused ----------

async function checkLeftover() {
  const s = await getSettings();
  const L = s.notify.leftover;
  if (!L.on) return;
  const now = Date.now();
  const items = [];
  if ((await enabledProviders()).includes('claude')) {
    const w = findLimit((await claude.snapshot()).usage, 'weekly');
    if (w?.resetsAt) items.push({ id: 'claude-weekly', name: tr('Claude weekly limit'), percent: w.percent, resetsAt: w.resetsAt });
  }
  const cx = await db.get('agents:codex');
  const cw = cx?.main?.secondary;
  if (cw?.resetsAt && (cw.windowMinutes || 0) >= 24 * 60) items.push({ id: 'codex-weekly', name: codexName(cw, true), percent: cw.usedPercent, resetsAt: cw.resetsAt });
  for (const it of items) {
    const left = it.resetsAt - now;
    if (left <= 0 || left > L.hours * HOUR || it.percent >= L.below) continue;
    await fire(s, `leftover|${it.id}|${it.resetsAt}`, tr('$1: $2% still unused', it.name, Math.round(100 - it.percent)),
      tr('It resets $1, in $2 h. Unused allowance does not carry over, so this is a good time for heavier work.', clock(it.resetsAt), Math.max(1, Math.round(left / HOUR))));
  }
}

// Run one piece of background work without letting its failure stop the rest.
// Failures are kept (last 20) for the diagnostics in settings, not printed to the console.
async function safely(fn, where = '') {
  try { await fn(); } catch (e) { noteError(where, e); }
}

function noteError(where, e) {
  const entry = { at: Date.now(), where: String(where).slice(0, 60), message: String(e?.message || e).slice(0, 300) };
  db.update('errors', (list) => [...(Array.isArray(list) ? list : []), entry].slice(-20), []).catch(() => {});
}

// ---------- peak hours ----------

async function schedulePeakAlarms() {
  await chrome.alarms.clear('peak-soon');
  await chrome.alarms.clear('peak-end');
  await chrome.alarms.clear('peak-flip');
  const s = await getSettings();
  if (!s.peak.enabled || !(await enabledProviders()).includes('claude')) return;
  const p = peakNow(s.peak);
  if (p.active) {
    if (s.notify.peakEnd) chrome.alarms.create('peak-end', { when: p.end + 1000 });
  } else if (p.next) {
    if (s.notify.peakBefore > 0) {
      const when = p.next.start - s.notify.peakBefore * 60000;
      chrome.alarms.create('peak-soon', { when: Math.max(Date.now() + 1000, when) });
    }
    if (s.notify.peakEnd) chrome.alarms.create('peak-end', { when: p.next.end + 1000 });
  }
  // Recheck at the next boundary so the pill and badge flip on time.
  const boundary = p.active ? p.end : p.next?.start;
  if (boundary) chrome.alarms.create('peak-flip', { when: boundary + 1000 });
}

const clock = (t) => new Date(t).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });

async function onPeakAlarm(name) {
  const s = await getSettings();
  // Peak hours only change the 5-hour session limit, so stay quiet when there is none (verified Ultra).
  if (!(await enabledProviders()).includes('claude')) return;
  const u = (await claude.snapshot()).usage;
  if (u && !findLimit(u, 'session')) return;
  const p = peakNow(s.peak);
  if (name === 'peak-soon' && !p.active && p.next) {
    await fire(s, `peak-soon|${p.next.start}`, tr('Claude peak hours start at $1', clock(p.next.start)),
      tr('Until $1, the 5-hour session limit runs out faster in Claude chat. Weekly limits and Claude Code on Pro and Max are not affected.', clock(p.next.end)));
  }
  if (name === 'peak-end' && !p.active) {
    await fire(s, `peak-end|${new Date().toDateString()}`, tr('Claude peak hours are over'), tr('Sessions go further again until the next peak.'));
  }
  await schedulePeakAlarms();
  changed();
}

// ---------- daily recap ----------

async function scheduleRecap() {
  await chrome.alarms.clear('recap');
  const s = await getSettings();
  if (!s.recap.on) return;
  const d = new Date();
  d.setHours(Math.floor(s.recap.at / 60), s.recap.at % 60, 0, 0);
  if (d.getTime() <= Date.now() + 1000) d.setDate(d.getDate() + 1);
  chrome.alarms.create('recap', { when: d.getTime() });
}

async function sendRecap() {
  const s = await getSettings();
  if (!s.recap.on) return;
  const hours = await db.get('tok:hours', {});
  const by = totalsFor(hours, localDay());
  const chat = sum(by);
  const sm = await db.get('agents:summary');
  let agentTokens = 0;
  for (const a of Object.values(sm?.agents || {})) for (const [k, r] of Object.entries(a.hours || {})) if (k.startsWith(localDay())) agentTokens += r[0] + r[1];
  const top = Object.entries(by).sort((a, b) => (b[1].in + b[1].out) - (a[1].in + a[1].out))[0];
  const parts = [tr('$1 tokens in AI chats', shortNum(chat))];
  if (agentTokens) parts.push(tr('$1 in coding agents', shortNum(agentTokens)));
  if (top) parts.push(tr('most in $1', byId(top[0])?.name || top[0]));
  const c = (await enabledProviders()).includes('claude') ? (await claude.snapshot()).usage : null;
  const wk = findLimit(c, 'weekly');
  if (wk) parts.push(tr('Claude weekly limit at $1%', Math.round(wk.percent)));
  await fire(s, `recap|${localDay()}`, tr('Your AI day'), `${parts.join(', ')}.`);
}

// ---------- alarms ----------

async function ensurePoll() {
  const s = await getSettings();
  const a = await chrome.alarms.get('poll');
  if (!a || a.periodInMinutes !== s.pollMinutes) chrome.alarms.create('poll', { periodInMinutes: s.pollMinutes, delayInMinutes: 0.1 });
  if (!(await chrome.alarms.get('daily'))) chrome.alarms.create('daily', { periodInMinutes: 24 * 60, delayInMinutes: 5 });
  if (s.badge === 'rotate') { if (!(await chrome.alarms.get('badge-rotate'))) chrome.alarms.create('badge-rotate', { periodInMinutes: 0.5 }); }
  else await chrome.alarms.clear('badge-rotate');
}

chrome.alarms.onAlarm.addListener((alarm) => { safely(() => onAlarm(alarm), 'alarm ' + alarm.name); });

async function onAlarm(alarm) {
  const n = alarm.name;
  const on = await enabledProviders();
  if (n === 'poll') {
    if (on.includes('claude')) await safely(async () => { const org = await claude.currentOrg(); if (org) await claude.refresh(org, 'poll'); });
    if (on.includes('grok')) await safely(async () => refreshGrok(await getSettings()));
    if (on.includes('cursor')) await safely(async () => refreshCursor(await getSettings()));
    await safely(async () => agents.refresh(await getSettings()));
    await safely(async () => status.refresh(await getSettings()));
    await safely(checkLeftover);
    changed();
  } else if (n === 'badge-rotate') {
    rotateAt += 1;
    await updateBadge();
  } else if (n === 'recap') {
    await sendRecap();
    await scheduleRecap();
  } else if (n.startsWith('claude-reset:') || n.startsWith('claude-turn:')) {
    const org = n.split(':')[1];
    if (!on.includes('claude')) return;
    if (n.startsWith('claude-turn:')) await claude.refresh(org, 'turn').then(() => claude.closeTurn(org));
    else await claude.refresh(org, 'reset');
  } else if (n.startsWith('peak-')) {
    await onPeakAlarm(n);
  } else if (n === 'daily') {
    await prune((await getSettings()).retentionDays);
  }
}

chrome.notifications.onClicked.addListener((id) => {
  chrome.notifications.clear(id).catch(() => {});
  chrome.tabs.create({ url: chrome.runtime.getURL('src/dashboard/dashboard.html') }).catch(() => {});
});

// ---------- messages ----------

let kimiAt = null;
async function handlePage(msg, v, sender) {
  const s = await getSettings();
  const p = v.provider;
  if (p === 'kimi') {
    // kimi.ai and kimi.com sign in separately; remember which one is in use for links to it.
    let o = null;
    try { o = new URL(sender.tab.url).origin; } catch { /* no address */ }
    if (o && o !== kimiAt) { kimiAt = o; await db.set({ 'origin:kimi': o }); }
  }
  switch (msg.type) {
    case 'hr:hello':
    case 'hr:tick': {
      const org = await claude.resolveOrg(msg.orgId);
      if (!org) return { ok: false };
      if (msg.visible && msg.conversationId) await claude.markSeen(org, msg.conversationId, msg.title);
      const latest = (await claude.snapshot()).usage;
      const stale = !latest?.checkedAt || Date.now() - latest.checkedAt > (msg.type === 'hr:hello' ? 15000 : 45000);
      if (stale && msg.visible) await claude.refresh(org, msg.type);
      if (msg.type === 'hr:hello') return { ok: true, state: await pillState('claude') };
      return { ok: true };
    }
    case 'hr:turn-start': {
      const org = await claude.resolveOrg(msg.orgId);
      if (org) await claude.onTurnStart(org, msg, v.tabId);
      return { ok: true };
    }
    case 'hr:turn-end': {
      const org = await claude.resolveOrg(msg.orgId);
      if (org) await claude.onTurnEnd(org, msg);
      return { ok: true };
    }
    case 'tok:count': {
      const r = await countMessage(p, msg, s);
      if (r.counted) changed();
      return r;
    }
    case 'tok:context': {
      await setContext(p, msg);
      const L = s.notify.longChat;
      if (L.on && msg.chatId && msg.tokens >= L.at) {
        const step = msg.tokens >= L.at * 2 ? 2 : 1;
        const name = byId(p)?.name || 'AI';
        await fire(s, `longchat|${p}|${msg.chatId}|${step}`,
          step === 2 ? tr('Very long $1 chat: about $2k tokens', name, Math.round(msg.tokens / 1000).toLocaleString(locale())) : tr('Long $1 chat: about $2k tokens', name, Math.round(msg.tokens / 1000).toLocaleString(locale())),
          tr('$1Each reply makes $2 read the whole conversation again, so long chats use your limits faster. A new chat that starts with a short summary goes further.', msg.title && !s.privacy ? `"${String(msg.title).slice(0, 60)}". ` : '', name));
      }
      return { ok: true };
    }
    case 'hr:context': {
      if (!s.pill.fullContext) return { ok: true, context: null };
      const org = await claude.resolveOrg(msg.orgId);
      if (!org) return { ok: false };
      const plan = (await claude.snapshot()).orgs.find((o) => o.id === org)?.plan || null;
      const ctx = await claudeContext(org, msg.conversationId, plan).catch((e) => { noteError('context', e); return null; });
      if (!ctx) return { ok: true, context: null };
      // What the next turn would cost through the API: the whole context as input, at list price,
      // and the same when it is still in the prompt cache (cache reads cost a tenth of input).
      const price = ctx.modelId ? priceFor(ctx.modelId, s.cost.prices) : null;
      const api = price ? { fresh: (ctx.total * price.in) / 1e6, cached: (ctx.total * price.cacheRead) / 1e6, custom: price.custom } : null;
      const L = s.notify.longChat;
      if (L.on && ctx.total >= L.at) {
        const step = ctx.total >= L.at * 2 ? 2 : 1;
        await fire(s, `longchat|claude|${msg.conversationId}|${step}`,
          step === 2 ? tr('Very long Claude chat: about $1k tokens', Math.round(ctx.total / 1000).toLocaleString(locale())) : tr('Long Claude chat: about $1k tokens', Math.round(ctx.total / 1000).toLocaleString(locale())),
          tr('Claude reads all of it again on every reply, including files, tool results and project knowledge, so long chats use your limits faster. A new chat that starts with a short summary goes further.'));
      }
      if (L.on && ctx.window && ctx.total >= ctx.window * 0.75) {
        await fire(s, `ctxwin|claude|${msg.conversationId}`,
          tr('This Claude chat is $1% of the $2 context window', Math.round(ctx.percent), ctx.model || 'model'),
          tr('Near the limit, claude.ai summarizes earlier messages on paid plans with code execution on, and details from early in the chat can be lost. Starting a new chat keeps them.'));
      }
      return { ok: true, context: { ...ctx, api, currency: s.cost.currency, showCost: s.cost.show } };
    }
    case 'tok:draft':
      return { ok: true, tokens: msg.text ? countTokens(msg.text) : 0 };
    case 'grok:limits':
      await recordGrok(msg.model, msg.kind, msg.data, s);
      await noteGrokModel(msg.model);
      changed();
      return { ok: true };
    case 'grok:model':
      await noteGrokModel(msg.model);
      return { ok: true };
    case 'chatgpt:codex': {
      const l = agents.codexFromWeb(msg.data);
      if (l) { await agents.recordCodexLimits(l, s); changed(); }
      return { ok: true };
    }
    case 'chatgpt:init':
      await recordChatGPT(msg.data, s);
      changed();
      return { ok: true };
    case 'tp:pill-pos': {
      const cur = await getSettings();
      await saveSettings({ ...cur, pill: { ...cur.pill, pos: { x: msg.x, y: msg.y } } });
      changed();
      return { ok: true };
    }
    case 'tp:side-collapse': {
      const cur = await getSettings();
      await saveSettings({ ...cur, pill: { ...cur.pill, sideCollapsed: msg.collapsed } });
      changed();
      return { ok: true };
    }
    case 'tp:prefs': {
      const cur = await getSettings();
      const pill = { ...cur.pill };
      for (const k of ['placement', 'show', 'topMeter']) if (msg[k] !== undefined && msg[k] !== null) pill[k] = msg[k];
      await saveSettings({ ...cur, pill });
      changed();
      return { ok: true };
    }
    case 'tp:transfer': {
      if (msg.to === 'cursor') return { ok: await transfer.openCursor(msg.text) };
      if (!(await enabledProviders()).includes(msg.to)) return { ok: false, off: true };
      return { ok: await transfer.openWith(msg.to, msg.text, { provider: p, tabId: v.tabId, url: sender.tab.url, task: msg.task || null }) };
    }
    case 'tp:hello':
      // A cursor.com tab just opened: read the plan usage now rather than at the next check.
      if (p === 'cursor') setTimeout(() => safely(async () => { if (await refreshCursor(await getSettings())) changed(); }), 1500);
      return { ok: true };
    case 'tp:strings': {
      const code = resolveLanguage(s.language);
      return { ok: true, lang: code, dir: dirOf(code), table: await tableFor(code) };
    }
    case 'tp:pending':
      return { ok: true, ...transfer.take(v.tabId, p) };
    case 'tp:return':
      return { ok: await transfer.back(v.tabId, msg.text, p) };
    case 'tp:open':
      await chrome.tabs.create({ url: chrome.runtime.getURL(msg.what === 'settings' ? 'src/options/options.html' : 'src/dashboard/dashboard.html') });
      return { ok: true };
    case 'tp:reading':
      await db.update('reading', (r) => ({ ...(r || {}), [p]: { found: msg.found, onChat: msg.onChat, at: Date.now() } }), {});
      return { ok: true, state: await pillState(p) };
    default:
      return null;
  }
}

async function handleExtension(msg) {
  switch (msg.type) {
    case 'ui:state':
      return fullState();
    case 'ui:refresh': {
      const on = await enabledProviders();
      if (on.includes('claude')) await safely(async () => {
        const org = await claude.resolveOrg(null);
        if (org) await claude.refresh(org, 'manual');
        await claude.loadOrgs(true);
      });
      if (on.includes('grok')) await safely(async () => refreshGrok(await getSettings()));
      if (on.includes('cursor')) await safely(async () => refreshCursor(await getSettings()));
      await safely(async () => agents.refresh(await getSettings()));
      await safely(async () => status.refresh(await getSettings(), true));
      changed();
      return fullState();
    }
    case 'ui:switch-org':
      if (typeof msg.orgId === 'string' && /^[0-9a-f-]{36}$/i.test(msg.orgId)) {
        await claude.setCurrentOrg(msg.orgId);
        await claude.refresh(msg.orgId, 'manual');
        changed();
      }
      return fullState();
    case 'ui:settings':
      return getSettings();
    case 'ui:agents-check': {
      const st = await agents.hello();
      if (st.state === 'connected') await agents.refresh(await getSettings());
      changed();
      return fullState();
    }
    case 'ui:set-settings': {
      const before = (await getSettings()).retentionDays;
      const s = await saveSettings(msg.settings);
      if (s.retentionDays < before) await safely(() => prune(s.retentionDays), 'prune');
      await ensurePoll();
      await schedulePeakAlarms();
      await scheduleRecap();
      await safely(async () => status.refresh(s, true));
      changed();
      return s;
    }
    case 'ui:enable': {
      if (!byId(msg.provider)) return { ok: false };
      await setOff(msg.provider, false);
      // The site's access comes with the install, or from the person in Chrome; only act if it is there.
      if (!(await enabledProviders()).includes(msg.provider)) return { ok: false, reason: 'no permission' };
      await registerProvider(msg.provider);
      if (msg.provider === 'claude') { await claude.resolveOrg(null).then((o) => o && claude.refresh(o, 'manual')); await schedulePeakAlarms(); }
      changed();
      return { ok: true };
    }
    case 'ui:disable': {
      const p = byId(msg.provider);
      if (!p) return { ok: false };
      await setOff(p.id, true);
      await unregisterProvider(p.id);
      // Tabs already open on it stop reading now, not at their next reload.
      for (const t of await chrome.tabs.query({ url: p.matches }).catch(() => [])) chrome.tabs.sendMessage(t.id, { type: 'tp:stop' }, { frameId: 0 }).catch(() => {});
      changed();
      return { ok: true };
    }
    case 'ui:clear': {
      await db.clearAll(['settings', 'secret:hmac', 'sites:off']);
      await db.seenClear();
      changed();
      return { ok: true };
    }
    case 'ui:transfer': {
      if (!PROVIDER_IDS.includes(msg.provider) || !PROVIDER_IDS.includes(msg.to) || byId(msg.provider).chat === false || !/^[A-Za-z0-9_-]{1,128}$/.test(msg.chatId || '')) return { ok: false, reason: tr('That chat cannot be moved.') };
      const on = await enabledProviders();
      if (!on.includes(msg.provider)) return { ok: false, reason: tr('Turn $1 on in settings first, so TokenPulse can read the chat.', byId(msg.provider).name) };
      const r = await transfer.readChat(msg.provider, msg.chatId, msg.to === 'cursor' ? 'cursor' : null);
      if (!r) return { ok: false, reason: tr('Could not read that chat. Check you are still signed in, open it once, and try again.') };
      if (msg.to === 'cursor') return { ok: await transfer.openCursor(r.text), n: r.n, left: r.left, cursor: true };
      if (!on.includes(msg.to)) return { ok: false, off: true, text: r.text, title: r.title, n: r.n, left: r.left };
      await transfer.openWith(msg.to, r.text, { provider: msg.provider, tabId: null, url: chatUrl(msg.provider, msg.chatId, await db.get('origin:kimi', null)), task: null });
      return { ok: true, n: r.n, left: r.left };
    }
    case 'ui:export': {
      const all = await db.getMany(await db.keys());
      delete all['secret:hmac'];
      return all;
    }
    default:
      return null;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    const enabled = await enabledProviders();
    const v = vet(msg, sender, enabled);
    // A tab still running on a site that is off, or that Chrome no longer allows, is told to stop.
    if (!v.ok) return v.off ? { stop: true } : null;
    return v.kind === 'extension' ? handleExtension(msg) : handlePage(msg, v, sender);
  })().then(sendResponse, () => sendResponse(null));
  return true;
});

// Nothing outside TokenPulse may talk to it.
chrome.runtime.onMessageExternal?.addListener(() => false);
chrome.runtime.onConnectExternal?.addListener((port) => port.disconnect());

// ---------- lifecycle ----------

async function startUp() {
  await safely(async () => { for (const id of await enabledProviders()) await injectOpenTabs(id); }, 'inject');
  await safely(scheduleRecap, 'recap');
  await safely(ensurePoll, 'poll');
  await safely(syncRegistrations, 'register');
  await safely(schedulePeakAlarms, 'peak');
  await safely(updateBadge, 'badge');
}

chrome.runtime.onInstalled.addListener((details) => {
  safely(async () => {
    if (!(await db.get('settings'))) await saveSettings({});
    await startUp();
    popupOnToolbarClick();
    if (details.reason === 'install') await chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#welcome') });
  }, 'install');
});

chrome.runtime.onStartup.addListener(() => { safely(startUp, 'startup'); });

claude.init({
  onChange: () => changed(),
  getSettings,
  // Claude usage that happened outside the browser: was it Claude Code?
  agentActive: async (withinMs) => {
    const t = await agents.lastActivity('claude-code');
    return !!t && Date.now() - t < withinMs;
  },
});
