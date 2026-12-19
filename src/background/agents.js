// Coding agents on this computer: Claude Code, Codex and Gemini CLI.
//
// A browser extension cannot read files, so TokenPulse asks its companion, a native messaging host
// the person installs once. Chrome starts the companion only for TokenPulse, and only after the
// person allowed "communicate with cooperating native applications". The companion answers with
// numbers; nothing in its replies is ever treated as code or markup.

import * as db from './db.js';
import { fire, markFired } from './notify.js';
import { paceStatus } from '../lib/pace.js';
import { tr, locale } from '../lib/i18n.js';

export const HOST = 'com.oldport.tokenpulse';
const AGENT_IDS = ['claude-code', 'codex', 'gemini-cli'];

export async function allowed() {
  try { return await chrome.permissions.contains({ permissions: ['nativeMessaging'] }); } catch { return false; }
}

// One request, one reply. Returns { ok, ...reply } or { ok: false, error }.
async function ask(msg) {
  if (!(await allowed())) return { ok: false, error: 'not-allowed' };
  try {
    const reply = await chrome.runtime.sendNativeMessage(HOST, msg);
    return reply && typeof reply === 'object' ? reply : { ok: false, error: 'empty' };
  } catch (e) {
    const t = String(e?.message || e);
    if (/not found/i.test(t)) return { ok: false, error: 'not-installed' };
    if (/forbidden/i.test(t)) return { ok: false, error: 'forbidden' };
    if (/exited|disconnect/i.test(t)) return { ok: false, error: 'crashed' };
    return { ok: false, error: 'unreachable' };
  }
}

// ---------- checking what came back ----------

const num = (v) => (Number.isFinite(v) && v >= 0 && v < 1e13 ? v : 0);
const str = (v, max) => (typeof v === 'string' ? v.replace(/[^\w .@:+/-]/g, '').slice(0, max) : null);
const row = (r) => (Array.isArray(r) ? r.slice(0, 6).map(num) : [0, 0, 0, 0, 0, 0]);
const HOUR_KEY = /^\d{4}-\d{2}-\d{2}T\d{2}$/;

function cleanWindow(w) {
  if (!w || typeof w !== 'object') return null;
  const used = Number(w.usedPercent);
  if (!Number.isFinite(used)) return null;
  return {
    usedPercent: Math.max(0, Math.min(100, used)),
    windowMinutes: Number.isFinite(w.windowMinutes) && w.windowMinutes > 0 ? w.windowMinutes : null,
    resetsAt: Number.isFinite(w.resetsAt) ? w.resetsAt : null,
  };
}

function cleanSummary(s) {
  const out = { generatedAt: num(s?.generatedAt) || Date.now(), agents: {} };
  for (const id of AGENT_IDS) {
    const a = s?.agents?.[id];
    if (!a || typeof a !== 'object') continue;
    const hours = {};
    for (const [k, v] of Object.entries(a.hours || {}).slice(0, 24 * 92)) if (HOUR_KEY.test(k)) hours[k] = row(v);
    const map = (o, max) => Object.fromEntries(Object.entries(o || {}).slice(0, max).map(([k, v]) => [str(k, 80) || 'unknown', row(v)]));
    out.agents[id] = {
      found: !!a.found,
      files: num(a.files),
      lastActivity: num(a.lastActivity) || null,
      total: row(a.total),
      hours,
      models: map(a.models, 40),
      // Tokens per day and model, so a cost can be worked out for any range.
      modelDays: Object.fromEntries(Object.entries(a.modelDays || {}).slice(0, 92 * 12)
        .filter(([k]) => /^\d{4}-\d{2}-\d{2}\|.{1,80}$/.test(k)).map(([k, v]) => [k, row(v)])),
      projects: map(a.projects, 30),
      sessions: (Array.isArray(a.sessions) ? a.sessions : []).slice(0, 40).map((x) => ({
        id: str(x?.id, 64), project: str(x?.project, 60), model: str(x?.model, 80),
        first: num(x?.first), last: num(x?.last), u: row(x?.u),
      })),
      limits: a.limits ? { source: 'logs', at: num(a.limits.at), primary: cleanWindow(a.limits.primary), secondary: cleanWindow(a.limits.secondary) } : null,
    };
  }
  return out;
}

function cleanCodexLimits(l) {
  if (!l || typeof l !== 'object' || l.error) return null;
  const snap = (x) => x && {
    id: str(x.id, 60), name: str(x.name, 60), plan: str(x.plan, 30), reached: str(x.reached, 40),
    primary: cleanWindow(x.primary), secondary: cleanWindow(x.secondary),
    credits: x.credits ? { has: !!x.credits.has, unlimited: !!x.credits.unlimited, balance: str(x.credits.balance, 20) } : null,
  };
  return {
    source: l.source === 'codex-web' ? 'codex-web' : 'codex-app',
    at: num(l.at) || Date.now(),
    main: snap(l.main),
    extra: (Array.isArray(l.extra) ? l.extra : []).slice(0, 8).map(snap).filter((x) => x && (x.primary || x.secondary)),
  };
}

// ChatGPT's own /backend-api/wham/usage answer, seen when you open Codex on chatgpt.com.
export function codexFromWeb(data) {
  const win = (w) => w && typeof w === 'object' && Number.isFinite(+w.used_percent) ? {
    usedPercent: Math.max(0, Math.min(100, +w.used_percent)),
    windowMinutes: Number.isFinite(+w.limit_window_seconds) ? +w.limit_window_seconds / 60 : null,
    resetsAt: Number.isFinite(+w.reset_at) ? +w.reset_at * 1000 : Number.isFinite(+w.reset_after_seconds) ? Date.now() + +w.reset_after_seconds * 1000 : null,
  } : null;
  const rl = data?.rate_limit;
  if (!rl) return null;
  return cleanCodexLimits({
    source: 'codex-web', at: Date.now(),
    main: { id: 'codex', plan: data.plan_type, primary: win(rl.primary_window), secondary: win(rl.secondary_window) },
    extra: (Array.isArray(data.additional_rate_limits) ? data.additional_rate_limits : []).map((x) => ({
      id: x?.metered_feature, name: x?.limit_name, primary: win(x?.rate_limit?.primary_window), secondary: win(x?.rate_limit?.secondary_window),
    })),
  });
}

// ---------- refreshing ----------

export async function status() {
  return db.get('agents:status', { state: (await allowed()) ? 'unknown' : 'not-allowed' });
}

export async function hello() {
  const r = await ask({ type: 'hello' });
  const st = r.ok
    ? { state: 'connected', version: str(r.version, 20), platform: str(r.platform, 20), agents: Object.fromEntries(AGENT_IDS.map((id) => [id, { found: !!r.agents?.[id]?.found }])), at: Date.now() }
    : { state: r.error, at: Date.now() };
  await db.set({ 'agents:status': st });
  return st;
}

let inflight = null;
export function refresh(settings) {
  if (inflight) return inflight;
  inflight = doRefresh(settings).finally(() => { inflight = null; });
  return inflight;
}

async function doRefresh(settings) {
  if (!(await allowed())) return null;
  const r = await ask({ type: 'summary', days: settings.agents.days, projectNames: settings.agents.projectNames });
  if (!r.ok) {
    await db.set({ 'agents:status': { ...(await db.get('agents:status', {})), state: r.error, at: Date.now() } });
    return null;
  }
  const summary = cleanSummary(r.summary);
  await db.set({ 'agents:summary': summary });
  await db.update('agents:status', (s) => ({ ...(s || {}), state: 'connected', at: Date.now() }), {});

  let limits = null;
  if (settings.agents.codexLimits && summary.agents.codex?.found) {
    const l = await ask({ type: 'codex-limits' });
    limits = l.ok ? cleanCodexLimits(l.limits) : null;
  }
  // Fall back to the last limits Codex wrote into its own session log.
  const fromLogs = summary.agents.codex?.limits;
  if (!limits && fromLogs && (fromLogs.primary || fromLogs.secondary)) {
    limits = { source: 'logs', at: fromLogs.at, main: { id: 'codex', primary: fromLogs.primary, secondary: fromLogs.secondary }, extra: [] };
  }
  if (limits) await recordCodexLimits(limits, settings);
  return summary;
}

export async function recordCodexLimits(limits, settings) {
  const prev = await db.get('agents:codex');
  // Keep the newest reading whatever its source.
  if (prev && prev.at > limits.at) return;
  await db.set({ 'agents:codex': limits });
  await db.update('agents:codex-hist', (h) => {
    const list = h || [];
    const p = { t: limits.at, p: limits.main?.primary?.usedPercent ?? null, s: limits.main?.secondary?.usedPercent ?? null };
    const last = list[list.length - 1];
    if (!last || last.p !== p.p || last.s !== p.s || p.t - last.t > 15 * 60 * 1000) list.push(p);
    return list.filter((x) => x.t > Date.now() - 14 * 864e5).slice(-3000);
  }, []);
  await notifyCodex(prev, limits, settings);
}

export function windowElapsed(w, now = Date.now()) {
  if (!w?.windowMinutes || !w.resetsAt || w.resetsAt <= now) return null;
  return Math.min(100, Math.max(0, (1 - (w.resetsAt - now) / (w.windowMinutes * 60000)) * 100));
}

const winName = (w, fallback) => {
  const m = w?.windowMinutes;
  if (!m) return fallback;
  if (m <= 48 * 60) return tr('$1-hour limit', Math.round(m / 60));
  if (m >= 7 * 1440 - 60 && m <= 7 * 1440 + 60) return tr('weekly limit');
  if (m >= 28 * 1440 && m <= 31 * 1440) return tr('monthly limit');
  return tr('$1-day limit', Math.round(m / 1440));
};
const clock = (t) => new Date(t).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' });

async function notifyCodex(prev, cur, s) {
  const items = [];
  for (const snap of [cur.main, ...(cur.extra || [])]) {
    if (!snap) continue;
    const label = snap.name && snap.id !== 'codex' ? snap.name : 'Codex';
    for (const [k, w] of [['primary', snap.primary], ['secondary', snap.secondary]]) if (w) items.push({ key: `${snap.id}|${k}`, label: tr('$1 $2', label, winName(w, k === 'primary' ? tr('short limit') : tr('long limit'))), w, prevW: (prev?.main?.id === snap.id ? prev.main : prev?.extra?.find((x) => x.id === snap.id))?.[k] });
  }
  for (const it of items) {
    const used = it.w.usedPercent;
    const reset = it.w.resetsAt ? Math.round(it.w.resetsAt / 600000) : 'x';
    const crossed = [...s.notify.thresholds].reverse().find((t) => used >= t);
    if (crossed) {
      const ids = s.notify.thresholds.filter((t) => t <= crossed).map((t) => `codex|th|${it.key}|${reset}|${t}`);
      await fire(s, ids[ids.length - 1], tr('$1: $2% used', it.label, Math.round(used)), it.w.resetsAt ? tr('Resets $1.', clock(it.w.resetsAt)) : tr('Open TokenPulse for details.'));
      await markFired(ids);
    }
    if (s.notify.pace && used >= 40 && paceStatus(used, windowElapsed(it.w)) === 'ahead') {
      await fire(s, `codex|pace|${it.key}|${reset}`, tr('$1 is ahead of pace', it.label), tr('$1% used with $2% of the window gone.', Math.round(used), Math.round(windowElapsed(it.w) ?? 0)));
    }
    if (s.notify.reset && it.prevW && it.prevW.usedPercent >= 80 && used <= it.prevW.usedPercent - 50) {
      await fire(s, `codex|rs|${it.key}|${reset}`, tr('$1 has reset', it.label), tr('You\'re at $1% now.', Math.round(used)));
    }
  }
}

// When did Claude Code last write to its log? Used to name Claude usage that happened outside the browser.
export async function lastActivity(agentId) {
  if (!(await allowed())) return null;
  const r = await ask({ type: 'activity' });
  const t = r.ok ? r.activity?.[agentId] : null;
  return Number.isFinite(t) ? t : null;
}

export async function snapshot() {
  const v = await db.getMany(['agents:status', 'agents:summary', 'agents:codex', 'agents:codex-hist']);
  return {
    allowed: await allowed(),
    status: v['agents:status'] || null,
    summary: v['agents:summary'] || null,
    codex: v['agents:codex'] || null,
    codexHist: v['agents:codex-hist'] || [],
  };
}
