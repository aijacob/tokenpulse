// Turns the service worker's raw state into what the pages draw.

import { tr, N_ } from '../lib/i18n.js';
import { byId, PROVIDERS } from '../lib/providers.js';
import { primaryLimit, elapsedPct, level, burnRate, projectFull, findLimit, HOUR, limitLabel } from '../lib/usage.js';
import { paceStatus, budgetPace, dayElapsed, weekElapsed } from '../lib/pace.js';
import { peakNow, isPeak } from '../lib/peak.js';
import { clock, duration, dayKey, pts, money } from './common.js';
import { grokModelName } from '../lib/grok-models.js';
import { costOf } from '../lib/prices.js';

const DAY = 24 * HOUR;

// ---------- limits ----------

function codexElapsed(w, now) {
  if (!w?.windowMinutes || !w.resetsAt || w.resetsAt <= now) return null;
  return Math.min(100, Math.max(0, (1 - (w.resetsAt - now) / (w.windowMinutes * 60000)) * 100));
}

function agoShort(t, now) {
  const m = Math.round((now - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return tr('$1 min ago', m);
  return clock(t, now);
}

function claudeForecast(l, u, hist, now) {
  if (l.percent >= 100) return l.resetsAt ? tr('Limit reached. You can send again in $1.', duration(l.resetsAt - now)) : tr('Limit reached.');
  if (l.key === 'weekly' && u.pace?.state === 'heads_up' && u.pace.runsOutAt) return tr('claude.ai expects this to run out $1, before it resets.', clock(u.pace.runsOutAt));
  if (l.key !== 'session') return null;
  const from = Math.max(l.resetsAt && l.windowMs ? l.resetsAt - l.windowMs : now - HOUR, now - HOUR);
  const series = hist.filter((p) => p.t >= from && Number.isFinite(p.session)).map((p) => ({ t: p.t, v: p.session }));
  series.push({ t: now, v: l.percent });
  const rate = burnRate(series, now);
  if (!rate) return tr('No usage in the last hour.');
  const proj = projectFull(l, rate, now);
  if (proj?.beforeReset) return tr('About $1% an hour lately. At that rate you hit the limit around $2$3.', pts(rate), clock(proj.at), l.resetsAt ? tr(', $1 before it resets', duration(l.resetsAt - proj.at)) : '');
  const left = Math.max(0, 100 - l.percent - rate * ((l.resetsAt - now) / HOUR));
  return tr('About $1% an hour lately. At that rate about $2% is left when it resets.', pts(rate), Math.round(left));
}

// claude.ai sends its own projection for the all-models weekly limit; it wins over the simple maths.
function weeklyPace(l, u, e) {
  if (l.key === 'weekly' && u.pace?.state) {
    const map = { heads_up: 'ahead', limit_hit: 'done', on_track: 'ontrack' };
    if (map[u.pace.state]) return map[u.pace.state];
  }
  return paceStatus(l.percent, e);
}

export function limitGroups(st) {
  const now = st.now;
  const groups = [];

  if (st.enabled.includes('claude')) {
    const c = st.claude;
    const u = c?.usage;
    const g = { provider: 'claude', name: 'Claude', rows: [], message: null, extra: null, lastReply: null, error: u?.error || null, checkedAt: u?.checkedAt };
    if (!c?.orgId) g.message = tr('Open claude.ai once in this browser so TokenPulse can find your account.');
    else if (!u?.limits) g.message = u?.error === 'signed-out' ? tr('Sign in to claude.ai in this browser.') : tr('Checking your Claude usage.');
    else if (!u.limits.length) g.message = tr('claude.ai reports no usage limits for this plan.');
    else {
      const primary = primaryLimit(u);
      for (const l of [primary, ...u.limits.filter((x) => x !== primary)]) {
        const e = elapsedPct(l, now);
        g.rows.push({
          key: l.key, name: limitLabel(l), value: `${Math.round(l.percent)}%`, percent: l.percent, elapsed: e,
          level: level(l, u, now), pace: weeklyPace(l, u, e),
          resetText: l.resetsAt ? tr('Resets $1', clock(l.resetsAt, now)) : tr('No reset scheduled'),
          note: claudeForecast(l, u, c.hist || [], now), primary: l === primary,
        });
      }
    }
    if (u?.extra) {
      const x = u.extra;
      const capped = Number.isFinite(x.limit) && x.limit > 0;
      g.extra = { used: money(x.used, x.currency), cap: capped ? money(x.limit, x.currency) : null, share: capped ? Math.min(100, (x.used / x.limit) * 100) : null, balance: Number.isFinite(x.balance) ? money(x.balance, x.currency) : null };
    }
    g.plan = c?.orgs?.find((o) => o.id === c.orgId)?.plan || null;
    const t = [...(c?.turns || [])].reverse().find((x) => x.measured);
    if (t) g.lastReply = t;
    groups.push(g);
  }

  if (st.enabled.includes('grok')) {
    const g = { provider: 'grok', name: 'Grok', rows: [], message: null };
    const models = Object.values(st.grok?.models || {}).sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0));
    for (const m of models) for (const e of m.entries || []) {
      if (!e.total) continue;
      const expired = e.resetsAt && e.resetsAt <= now;
      const used = expired ? 0 : (1 - e.remaining / e.total) * 100;
      const el = e.windowMs && e.resetsAt ? Math.max(0, (1 - (e.resetsAt - now) / e.windowMs) * 100) : null;
      g.rows.push({
        key: `${m.model}-${e.effort}`, name: `${grokModelName(m.model)}${e.effort ? tr(', $1 effort', e.effort) : ''}`,
        value: expired ? tr('$1 of $2 left', e.total, e.total) : tr('$1 of $2 left', e.remaining, e.total), percent: used, elapsed: expired ? null : el,
        level: used >= 90 ? 'danger' : used >= 75 ? 'warn' : 'ok', pace: paceStatus(used, el),
        resetText: e.resetsAt && e.resetsAt > now ? tr('Resets $1', clock(e.resetsAt, now)) : tr('Checked $1', clock(m.at, now)),
      });
    }
    if (!g.rows.length) g.message = tr('Send a message on grok.com and its query allowance shows up here.');
    groups.push(g);
  }

  const cx = st.agents?.codex;
  if (cx?.main) {
    const g = { provider: 'codex', name: 'Codex', rows: [], message: null, source: cx.source, checkedAt: cx.at };
    const winLabel = (w, fb) => {
      const m = w?.windowMinutes;
      if (!m) return fb;
      if (m <= 48 * 60) return tr('$1-hour limit', Math.round(m / 60));
      if (m >= 7 * 1440 - 60 && m <= 7 * 1440 + 60) return tr('Weekly limit');
      if (m >= 28 * 1440 && m <= 31 * 1440) return tr('Monthly limit');
      return tr('$1-day limit', Math.round(m / 1440));
    };
    for (const snap of [cx.main, ...(cx.extra || [])]) {
      for (const [k, w0] of [['primary', snap.primary], ['secondary', snap.secondary]]) {
        if (!w0) continue;
        // A reading taken before its window reset says nothing about the new window.
        const expired = w0.resetsAt && w0.resetsAt <= now;
        const w = expired ? { ...w0, usedPercent: 0, resetsAt: null } : w0;
        const e = codexElapsed(w, now);
        const name = `${snap.id && snap.id !== 'codex' && snap.name ? `${snap.name}, ` : ''}${winLabel(w, k === 'primary' ? tr('Short limit') : tr('Long limit'))}`;
        g.rows.push({
          key: `${snap.id}-${k}`, name, value: `${Math.round(w.usedPercent)}%`, percent: w.usedPercent, elapsed: e,
          level: w.usedPercent >= 90 ? 'danger' : w.usedPercent >= 75 || paceStatus(w.usedPercent, e) === 'ahead' ? 'warn' : 'ok',
          pace: paceStatus(w.usedPercent, e),
          resetText: expired ? tr('Reset since the last reading') : w.resetsAt && w.resetsAt > now ? tr('Resets $1', clock(w.resetsAt, now)) : tr('Checked $1', clock(cx.at, now)),
          primary: snap === cx.main && k === 'primary',
        });
      }
    }
    g.note = cx.source === 'codex-app' ? tr('From the Codex app, $1', agoShort(cx.at, now)) : cx.source === 'codex-web' ? tr('From Codex on chatgpt.com, $1', agoShort(cx.at, now)) : tr('From your last Codex session, $1', agoShort(cx.at, now));
    if (cx.main.plan) g.plan = String(cx.main.plan).replace(/^./, (x) => x.toUpperCase());
    groups.push(g);
  }

  if (st.enabled.includes('chatgpt')) {
    const g = { provider: 'chatgpt', name: 'ChatGPT', rows: [], message: null };
    const items = (st.chatgpt?.items || []).filter((i) => !i.resetsAt || i.resetsAt > now);
    // ChatGPT reports how many uses are left of each feature, not the total, so these rows have no bar.
    for (const i of items) {
      const out = i.state === 'blocked' || i.remaining === 0;
      g.rows.push({
        key: i.key || i.label, name: tr(i.label), value: i.state === 'blocked' ? tr('Limit reached') : tr('$1 left', i.remaining ?? '–'),
        percent: i.state === 'blocked' ? 100 : null, level: out ? 'danger' : i.remaining === 1 ? 'warn' : 'ok', pace: out ? 'done' : null,
        resetText: i.resetsAt ? `${out ? tr('Available') : tr('Resets')} ${clock(i.resetsAt, now)}` : '',
      });
    }
    if (g.rows.length && st.chatgpt?.at) g.note = tr('From chatgpt.com, $1. Updates when a ChatGPT page loads.', agoShort(st.chatgpt.at, now));
    if (!g.rows.length) g.message = tr('Open chatgpt.com once to see what is left of Thinking, images, uploads and deep research.');
    groups.push(g);
  }

  // Cursor (now Grok Build): plan usage read from the cursor.com dashboard.
  if (st.enabled.includes('cursor')) {
    const c = st.cursor;
    const g = { provider: 'cursor', name: 'Cursor', rows: [], message: null, plan: c?.plan ? c.plan.replace(/^./, (x) => x.toUpperCase()) : null };
    const span = c?.start && c?.end && c.end > c.start ? c.end - c.start : null;
    const cycleEl = span && now < c.end ? Math.min(100, Math.max(0, ((now - c.start) / span) * 100)) : null;
    const row = (key, name, p, resetsAt, el) => ({
      key, name, value: `${Math.round(p)}%`, percent: Math.min(100, p), elapsed: el,
      level: p >= 90 ? 'danger' : p >= 75 ? 'warn' : 'ok', pace: paceStatus(p, el),
      resetText: resetsAt && resetsAt > now ? tr('Resets $1', clock(resetsAt, now)) : tr('Checked $1', clock(c.at, now)),
    });
    if (c && !c.error) {
      if (c.unlimited) g.message = tr('Your Cursor plan is unlimited.');
      else if (c.noIncluded && !c.pool) g.message = tr('Your $1 plan has no included usage to track.', g.plan || tr('Cursor'));
      else if (c.total !== null && !c.noIncluded) {
        g.rows.push(row('cursor-total', tr('Included usage'), c.total, c.end, cycleEl));
        if (c.auto !== null) g.rows.push(row('cursor-auto', tr('Auto and Composer'), c.auto, c.end, cycleEl));
        if (c.api !== null) g.rows.push(row('cursor-api', tr('Named models (API)'), c.api, c.end, cycleEl));
      }
      if (c.pool) {
        const win = c.pool.start && c.pool.resetsAt > c.pool.start ? c.pool.resetsAt - c.pool.start : null;
        const el = win && c.pool.resetsAt > now ? Math.min(100, Math.max(0, (1 - (c.pool.resetsAt - now) / win) * 100)) : null;
        g.rows.push(row('cursor-pool', c.pool.label || tr('Weekly pool'), c.pool.percent, c.pool.resetsAt, el));
      }
      g.note = tr('From cursor.com, $1. Updates while a cursor.com tab is open.', agoShort(c.at, now));
    } else g.message = c?.error === 'signed-out' ? tr('Sign in on cursor.com to see your Cursor plan usage.') : tr('Open cursor.com/dashboard while signed in, and your Cursor plan usage shows up here.');
    groups.push(g);
  }
  return groups;
}

// ---------- tokens ----------

export function totals(hours, fromDay, toDay = dayKey()) {
  const by = {};
  for (const [k, v] of Object.entries(hours || {})) {
    const [hk, p] = k.split('|');
    const d = hk.slice(0, 10);
    if (d < fromDay || d > toDay) continue;
    const r = by[p] || (by[p] = { in: 0, out: 0, msgs: 0 });
    r.in += v.in; r.out += v.out; r.msgs += v.msgs;
  }
  return by;
}

export function tokenSummary(st, range) {
  const now = st.now;
  const from = range === '7d' ? dayKey(now - 6 * DAY) : dayKey(now);
  const by = totals(st.hours, from);
  const rows = PROVIDERS.filter((p) => by[p.id] || (st.enabled.includes(p.id) && p.chat !== false)).map((p) => {
    const r = by[p.id] || { in: 0, out: 0, msgs: 0 };
    return { id: p.id, name: p.name, in: r.in, out: r.out, msgs: r.msgs, total: r.in + r.out };
  }).sort((a, b) => b.total - a.total);
  const total = rows.reduce((a, r) => a + r.total, 0);

  const s = st.settings;
  let budget = null;
  if (range === '7d' && s.budgets.weekly) {
    budget = { ...budgetPace(total, s.budgets.weekly, weekElapsed(new Date(now), s.activeHours.start, s.activeHours.end)), spent: total, cap: s.budgets.weekly, period: 'week' };
  } else if (range !== '7d' && s.budgets.daily) {
    budget = { ...budgetPace(total, s.budgets.daily, dayElapsed(new Date(now), s.activeHours.start, s.activeHours.end)), spent: total, cap: s.budgets.daily, period: 'day' };
  }
  const perBudget = [];
  if (range !== '7d') {
    for (const [id, b] of Object.entries(s.budgets.perProvider || {})) {
      const r = rows.find((x) => x.id === id);
      perBudget.push({ id, name: byId(id)?.name || id, ...budgetPace(r?.total || 0, b.daily, dayElapsed(new Date(now), s.activeHours.start, s.activeHours.end)), spent: r?.total || 0, cap: b.daily });
    }
  }
  return { rows, total, budget, perBudget };
}

// Tokens per 30-minute slot over the last 24 hours, for the pulse line. Hours are the finest
// grain stored, so each hour is split evenly across its two slots.
export function pulseSeries(st) {
  const now = st.now;
  const out = [];
  const start = now - 24 * HOUR;
  for (let t = start - (start % (HOUR / 2)); t <= now; t += HOUR / 2) {
    const d = new Date(t);
    const hk = `${dayKey(t)}T${String(d.getHours()).padStart(2, '0')}`;
    let v = 0;
    for (const [k, row] of Object.entries(st.hours || {})) if (k.startsWith(hk + '|')) v += row.in + row.out;
    out.push({ t, v: v / 2, peak: st.enabled.includes('claude') && st.settings.peak.enabled && isPeak(t, st.settings.peak) });
  }
  return out;
}

// Tokens by weekday and hour, for "your busiest hours".
export function heatmap(st, days = 28) {
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  const from = dayKey(st.now - (days - 1) * DAY);
  for (const [k, v] of Object.entries(st.hours || {})) {
    const hk = k.split('|')[0];
    if (hk.slice(0, 10) < from) continue;
    const d = new Date(`${hk.slice(0, 10)}T${hk.slice(11, 13)}:00:00`);
    const wd = (d.getDay() + 6) % 7;
    grid[wd][d.getHours()] += v.in + v.out;
  }
  let best = null;
  grid.forEach((row, wd) => row.forEach((v, hr) => { if (v > 0 && (!best || v > best.v)) best = { wd, hr, v }; }));
  return { grid, best };
}

export function daily(st, days) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = dayKey(st.now - i * DAY);
    out.push({ day: d, by: totals(st.hours, d, d) });
  }
  return out;
}

// ---------- chats ----------

export function heaviestChats(st, range, limit = 6) {
  const now = st.now;
  const from = typeof range === 'number' ? now - range * DAY : range === '7d' ? now - 7 * DAY : new Date(new Date(now).setHours(0, 0, 0, 0)).getTime();
  const rows = [];
  for (const c of Object.values(st.chats || {})) {
    if ((c.last || 0) < from) continue;
    const win = byId(c.provider)?.context;
    rows.push({ provider: c.provider, chatId: c.chatId, title: c.title, total: (c.in || 0) + (c.out || 0), context: c.context || 0, contextShare: win && c.context ? Math.max(1, Math.round((c.context / win) * 100)) : null, msgs: c.msgs || 0, claudeSession: 0, claudeWeekly: 0 });
  }
  // Claude's measured cost per chat, in limit points.
  for (const t of st.claude?.turns || []) {
    if (t.t < from) continue;
    let r = rows.find((x) => x.provider === 'claude' && x.chatId === t.conv);
    if (!r) {
      r = { provider: 'claude', chatId: t.conv, title: t.conv.startsWith('__') ? null : t.title, total: 0, context: 0, msgs: 0, claudeSession: 0, claudeWeekly: 0, elsewhere: t.conv === '__elsewhere', claudeCode: t.conv === '__claude_code' };
      rows.push(r);
    }
    r.claudeSession += t.session || 0;
    r.claudeWeekly += t.weekly || 0;
    if (!r.title && t.title) r.title = t.title;
  }
  return rows
    .filter((r) => r.total > 0 || r.claudeSession > 0 || r.claudeWeekly > 0)
    .sort((a, b) => (b.total - a.total) || (b.claudeSession - a.claudeSession)).slice(0, limit);
}

// ---------- peak ----------

// How much of your use fell inside Claude's peak hours, from real readings only: chat tokens counted
// on the page, coding agent tokens from their logs, and Claude session changes measured around replies.
export function peakUsage(st, days = 7) {
  const cfg = st.settings.peak;
  if (!cfg.enabled) return null;
  const since = st.now - days * DAY;
  const fromDay = dayKey(since);
  const at = (hk) => new Date(`${hk.slice(0, 13)}:30:00`).getTime();
  const chats = { peak: 0, off: 0 };
  for (const [k, r] of Object.entries(st.hours || {})) {
    const hk = k.split('|')[0];
    if (hk.slice(0, 10) < fromDay) continue;
    const t = at(hk);
    if (!(t >= since)) continue;
    chats[isPeak(t, cfg) ? 'peak' : 'off'] += (r.in || 0) + (r.out || 0);
  }
  let agents = null;
  const ag = st.agents?.summary?.agents;
  if (ag) {
    agents = { peak: 0, off: 0 };
    for (const a of Object.values(ag)) for (const [hk, r] of Object.entries(a.hours || {})) {
      if (hk.slice(0, 10) < fromDay) continue;
      const t = at(hk);
      if (!(t >= since)) continue;
      agents[isPeak(t, cfg) ? 'peak' : 'off'] += (r[0] || 0) + (r[1] || 0);
    }
  }
  let claude = null;
  if (st.enabled.includes('claude')) {
    claude = { peak: { sum: 0, n: 0 }, off: { sum: 0, n: 0 } };
    for (const t of st.claude?.turns || []) {
      if (!(t.t >= since) || !Number.isFinite(t.session) || t.session <= 0 || t.conv === '__elsewhere') continue;
      const b = claude[isPeak(t.t, cfg) ? 'peak' : 'off'];
      b.sum += t.session; b.n += 1;
    }
  }
  return { days, chats, agents, claude };
}

export function peakInfo(st) {
  if (!st.enabled.includes('claude') || !st.settings.peak.enabled) return null;
  const sess = findLimit(st.claude?.usage, 'session');
  const p = peakNow(st.settings.peak, st.now);
  return { ...p, hasSession: !!sess };
}

export { elapsedPct, paceStatus };

// ---------- coding agents ----------

export const AGENTS = [
  { id: 'claude-code', name: 'Claude Code', color: 'claude' },
  { id: 'codex', name: 'Codex', color: 'chatgpt' },
  { id: 'gemini-cli', name: N_('Gemini CLI'), color: 'gemini' },
];

const R = { in: 0, out: 1, cacheRead: 2, cacheWrite: 3, msgs: 4, reasoning: 5 };

export function agentsView(st, range) {
  const ag = st.agents;
  if (!ag) return null;
  const connected = ag.allowed && ag.status?.state === 'connected' && ag.summary;
  if (!connected) return { connected: false, allowed: !!ag.allowed, state: ag.status?.state || null };
  const now = st.now;
  const span = typeof range === 'number' ? range : range === '7d' ? 7 : 1;
  const from = dayKey(now - (span - 1) * DAY);
  const rows = [];
  for (const a of AGENTS) {
    const s = ag.summary.agents?.[a.id];
    if (!s?.found) continue;
    const t = [0, 0, 0, 0, 0, 0];
    for (const [k, v] of Object.entries(s.hours || {})) {
      if (k.slice(0, 10) < from) continue;
      for (let i = 0; i < 6; i++) t[i] += v[i] || 0;
    }
    rows.push({ ...a, in: t[R.in], out: t[R.out], cacheRead: t[R.cacheRead], cacheWrite: t[R.cacheWrite], msgs: t[R.msgs], total: t[R.in] + t[R.out], last: s.lastActivity });
  }
  const projects = Object.create(null); // names come from folders, so no inherited ones
  for (const a of AGENTS) {
    for (const [name, v] of Object.entries(ag.summary.agents?.[a.id]?.projects || {})) {
      const p = projects[name] || (projects[name] = { name, total: 0, cacheRead: 0, agents: new Set() });
      p.total += v[0] + v[1];
      p.cacheRead += v[2];
      p.agents.add(a.name);
    }
  }
  // Per model for the chosen range, from daily rows when the companion sends them.
  const custom = st.settings.cost?.prices || [];
  const models = [];
  let ranged = true;
  for (const a of AGENTS) {
    const src = ag.summary.agents?.[a.id];
    if (!src) continue;
    const by = Object.create(null);
    if (src.modelDays && Object.keys(src.modelDays).length) {
      for (const [k, v] of Object.entries(src.modelDays)) {
        const [day, name] = [k.slice(0, 10), k.slice(11)];
        if (day < from) continue;
        const r = by[name] || (by[name] = [0, 0, 0, 0, 0, 0]);
        for (let i = 0; i < 6; i++) r[i] += v[i] || 0;
      }
    } else {
      ranged = false;
      Object.assign(by, src.models || {});
    }
    for (const [name, v] of Object.entries(by)) {
      const t = { in: v[0], out: v[1], cacheRead: v[2], cacheWrite: v[3] };
      models.push({ agent: a.name, color: a.color, name, ...t, msgs: v[4], cost: costOf(name, t, custom) });
    }
  }
  models.sort((x, y) => (y.in + y.out) - (x.in + x.out));
  const priced = models.filter((m) => m.cost !== null);
  return {
    connected: true,
    rows,
    total: rows.reduce((x, r) => x + r.total, 0),
    cache: rows.reduce((x, r) => x + r.cacheRead, 0),
    projects: Object.values(projects).sort((x, y) => y.total - x.total).map((p) => ({ ...p, agents: [...p.agents] })),
    models,
    cost: priced.length ? priced.reduce((x, m) => x + m.cost, 0) : null,
    unpriced: models.filter((m) => m.cost === null && m.name !== 'unknown' && m.in + m.out > 0).map((m) => m.name),
    modelsRanged: ranged,
    span,
    days: st.settings.agents.days,
    generatedAt: ag.summary.generatedAt,
  };
}

export function agentDaily(st, days) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = dayKey(st.now - i * DAY);
    const by = {};
    for (const a of AGENTS) {
      let v = 0;
      for (const [k, r] of Object.entries(st.agents?.summary?.agents?.[a.id]?.hours || {})) if (k.startsWith(d)) v += (r[0] || 0) + (r[1] || 0);
      if (v) by[a.id] = v;
    }
    out.push({ day: d, by });
  }
  return out;
}

export function hideName(st, name, fallback) {
  return st.settings.privacy ? fallback : (name || fallback);
}

// Tokens per hour over the last 24 hours, chats and coding agents together, with the parts.
export function pulseHours(st) {
  const now = st.now;
  const out = [];
  const pad = (x) => String(x).padStart(2, '0');
  for (let i = 23; i >= 0; i--) {
    const t = now - i * HOUR;
    const d = new Date(t);
    const hk = `${dayKey(t)}T${pad(d.getHours())}`;
    const parts = {};
    for (const [k, row] of Object.entries(st.hours || {})) {
      if (!k.startsWith(hk + '|')) continue;
      const p = k.split('|')[1];
      parts[p] = (parts[p] || 0) + row.in + row.out;
    }
    for (const a of AGENTS) {
      const r = st.agents?.summary?.agents?.[a.id]?.hours?.[hk];
      if (r && r[0] + r[1] > 0) parts[a.id] = (parts[a.id] || 0) + r[0] + r[1];
    }
    const v = Object.values(parts).reduce((x, y) => x + y, 0);
    out.push({ t, hk, v, parts, peak: st.enabled.includes('claude') && st.settings.peak.enabled && isPeak(t, st.settings.peak) });
  }
  return out;
}

// Tokens so far today against the same point yesterday, and this week against last week so far.
export function comparisons(st) {
  const now = new Date(st.now);
  const pad = (x) => String(x).padStart(2, '0');
  const hourNow = now.getHours();
  const sumDay = (day, uptoHour) => {
    let t = 0;
    for (const [k, row] of Object.entries(st.hours || {})) {
      const hk = k.split('|')[0];
      if (hk.slice(0, 10) === day && Number(hk.slice(11, 13)) <= uptoHour) t += row.in + row.out;
    }
    for (const a of AGENTS) for (const [hk, r] of Object.entries(st.agents?.summary?.agents?.[a.id]?.hours || {})) {
      if (hk.slice(0, 10) === day && Number(hk.slice(11, 13)) <= uptoHour) t += r[0] + r[1];
    }
    return t;
  };
  const today = sumDay(dayKey(st.now), hourNow);
  const yesterday = sumDay(dayKey(st.now - DAY), hourNow);
  let week = 0, lastWeek = 0;
  const dow = (now.getDay() + 6) % 7;
  for (let i = 0; i <= dow; i++) {
    week += sumDay(dayKey(st.now - i * DAY), i === 0 ? hourNow : 23);
    lastWeek += sumDay(dayKey(st.now - (i + 7) * DAY), i === 0 ? hourNow : 23);
  }
  const change = (a, b) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);
  return { today, yesterday, todayChange: change(today, yesterday), week, lastWeek, weekChange: change(week, lastWeek) };
}

export const PROVIDER_NAMES = Object.fromEntries([...PROVIDERS.map((p) => [p.id, p.name]), ...AGENTS.map((a) => [a.id, a.name])]);
