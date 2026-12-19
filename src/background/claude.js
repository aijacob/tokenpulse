// Claude: real usage limits from claude.ai, and the measured cost of each reply.

import * as db from './db.js';
import { request } from './net.js';
import { fire, markFired } from './notify.js';
import {
  parseUsage, findLimit, delta, windowRolled, elapsedPct, burnRate, projectFull, HOUR,
} from '../lib/usage.js';
import { paceStatus } from '../lib/pace.js';
import { tr, locale } from '../lib/i18n.js';
import { limitName } from '../lib/usage.js';

const K = {
  orgs: 'claude:orgs',
  current: 'claude:current',
  latest: (o) => `claude:latest:${o}`,
  hist: (o) => `claude:hist:${o}`,
  turns: (o) => `claude:turns:${o}`,
  open: (o) => `claude:open:${o}`,
  seen: (o) => `claude:seen:${o}`,
};
export const CLAUDE_KEYS = K;

const HISTORY_DAYS = 14;
const TURNS_MAX = 2000;
const TURN_READS_MS = [2500, 10000];
const TURN_OPEN_MS = 20000;
const SEEN_WINDOW_MS = 3 * 60 * 1000;
// A reply that never reports its end stops counting after this, so a stuck or forged
// "reply started" signal cannot soak up usage that belongs to something else.
const UNENDED_MAX_MS = 5 * 60 * 1000;

let onChange = () => {};
let getSettings = async () => ({});
let agentActive = async () => false;
export function init(hooks) {
  onChange = hooks.onChange;
  getSettings = hooks.getSettings;
  agentActive = hooks.agentActive || agentActive;
}

// ---------- accounts ----------

export async function loadOrgs(force = false) {
  const cached = await db.get(K.orgs, { list: [], at: 0 });
  if (!force && cached.list.length && Date.now() - cached.at < 12 * HOUR) return cached.list;
  const res = await request('claude', [{ method: 'GET', path: '/api/organizations' }]);
  const json = res['/api/organizations']?.json;
  if (Array.isArray(json)) {
    const list = json
      .filter((o) => o && typeof o.uuid === 'string')
      .map((o) => ({
        id: o.uuid,
        name: typeof o.name === 'string' ? o.name.slice(0, 80) : 'Personal',
        chat: !Array.isArray(o.capabilities) || o.capabilities.includes('chat'),
        plan: planOf(o),
      }));
    await db.set({ [K.orgs]: { list, at: Date.now() } });
    return list;
  }
  return cached.list;
}

// The plan name, from the capabilities and rate limit tier claude.ai lists for an organization.
// Only values claude.ai is known to send are named; anything else shows no plan rather than a guess.
// Max 20x was renamed Ultra (support.claude.com/en/articles/17728952).
function planOf(o) {
  if (typeof o.plan_display_name === 'string' && /^[\w .+-]{2,30}$/.test(o.plan_display_name.trim())) return o.plan_display_name.trim();
  const caps = Array.isArray(o.capabilities) ? o.capabilities.map(String) : [];
  const tier = typeof o.rate_limit_tier === 'string' ? o.rate_limit_tier : '';
  if (caps.includes('claude_max')) {
    if (/max_20x/.test(tier)) return 'Ultra';
    if (/max_5x/.test(tier)) return 'Max 5x';
    return 'Max';
  }
  if (caps.includes('claude_pro')) return 'Pro';
  return null;
}

export async function resolveOrg(hint) {
  if (hint) {
    if ((await db.get(K.current)) !== hint) await db.set({ [K.current]: hint });
    return hint;
  }
  const cur = await db.get(K.current);
  if (cur) return cur;
  const list = await loadOrgs(true);
  const pick = list.find((o) => o.chat) || list[0];
  if (pick) await db.set({ [K.current]: pick.id });
  return pick?.id || null;
}

export const currentOrg = () => db.get(K.current);
export const setCurrentOrg = (id) => db.set({ [K.current]: id });

// ---------- reading usage ----------

const inflight = new Map();
export function refresh(orgId, reason = 'poll') {
  if (!orgId) return Promise.resolve(null);
  if (inflight.has(orgId)) return inflight.get(orgId);
  const p = doRefresh(orgId, reason).finally(() => inflight.delete(orgId));
  inflight.set(orgId, p);
  return p;
}

async function doRefresh(orgId, reason) {
  const usagePath = `/api/organizations/${orgId}/usage?pace=1`;
  const res = await request('claude', [{ method: 'GET', path: usagePath }]);
  const r = res[usagePath];
  const prev = await db.get(K.latest(orgId));

  if (!r?.json) {
    const error = r?.status === 401 || r?.status === 403 ? 'signed-out' : r?.status ? `http-${r.status}` : 'offline';
    await db.set({ [K.latest(orgId)]: { ...(prev || {}), error, checkedAt: Date.now() } });
    onChange('claude');
    return prev;
  }

  let credits = null;
  if (r.json.spend?.enabled || r.json.extra_usage?.is_enabled) {
    const cp = `/api/organizations/${orgId}/prepaid/credits`;
    credits = (await request('claude', [{ method: 'GET', path: cp }]))[cp]?.json || null;
  }

  const usage = parseUsage(r.json, credits);
  const now = Date.now();
  const latest = { ...usage, fetchedAt: now, checkedAt: now, error: null };
  await db.set({ [K.latest(orgId)]: latest });
  await appendHistory(orgId, latest);
  if (prev?.limits) await attribute(orgId, prev, latest);
  await notifyLimits(orgId, prev, latest);
  await scheduleResetAlarms(orgId, latest);
  onChange('claude', reason);
  return latest;
}

async function appendHistory(orgId, u) {
  await db.update(K.hist(orgId), (hist) => {
    const list = hist || [];
    const point = { t: u.fetchedAt };
    for (const l of u.limits) point[l.key] = l.percent;
    const last = list[list.length - 1];
    const same = last && u.limits.every((l) => last[l.key] === l.percent);
    if (same && u.fetchedAt - last.t < 15 * 60 * 1000) return list;
    list.push(point);
    const cutoff = Date.now() - HISTORY_DAYS * 24 * HOUR;
    return list.filter((p) => p.t >= cutoff).slice(-4000);
  }, []);
}

// ---------- what did that reply cost? ----------

async function attribute(orgId, prev, cur) {
  const dSession = delta(findLimit(prev, 'session'), findLimit(cur, 'session'));
  const dWeekly = delta(findLimit(prev, 'weekly'), findLimit(cur, 'weekly'));
  if (dSession <= 0 && dWeekly <= 0) return;

  const now = Date.now();
  const open = await db.get(K.open(orgId));
  const seen = await db.get(K.seen(orgId));
  const stillOpen = open && !open.closed && (open.endedAt
    ? now - open.endedAt < TURN_OPEN_MS
    : now - open.startedAt < UNENDED_MAX_MS);

  let target;
  if (stillOpen) target = { conv: open.conversationId || '__unknown', title: open.title, measured: true, turnId: open.id };
  else if (seen?.conversationId && now - seen.at < SEEN_WINDOW_MS) target = { conv: seen.conversationId, title: seen.title, measured: false };
  else if (await agentActive(6 * 60 * 1000).catch(() => false)) target = { conv: '__claude_code', title: null, measured: false };
  else target = { conv: '__elsewhere', title: null, measured: false };

  let entry;
  await db.update(K.turns(orgId), (t) => {
    const turns = t || [];
    const last = turns[turns.length - 1];
    if (target.turnId && last?.turnId === target.turnId) {
      last.session += dSession;
      last.weekly += dWeekly;
      entry = last;
    } else {
      entry = { t: now, turnId: target.turnId || null, conv: target.conv, title: target.title || null, session: dSession, weekly: dWeekly, measured: target.measured };
      turns.push(entry);
    }
    return turns.slice(-TURNS_MAX);
  }, []);

  if (target.measured && open?.tabId != null) {
    chrome.tabs.sendMessage(open.tabId, { type: 'tp:reply-cost', session: entry.session, weekly: entry.weekly }, { frameId: 0 }).catch(() => {});
  }
}

const turnStarts = new Map();
const turnTimers = new Map();

export function onTurnStart(orgId, msg, tabId) {
  const p = startTurn(orgId, msg, tabId);
  turnStarts.set(orgId, p);
  return p;
}

async function startTurn(orgId, msg, tabId) {
  const now = Date.now();
  const open = await db.get(K.open(orgId));
  const sameChat = open && (!msg.conversationId || !open.conversationId || open.conversationId === msg.conversationId);
  const live = open && !open.closed && ((open.active > 0 && now - open.startedAt < UNENDED_MAX_MS) || (open.endedAt && now - open.endedAt < TURN_OPEN_MS));
  if (sameChat && live) {
    open.active = (open.active || 0) + 1;
    open.endedAt = null;
    if (!open.conversationId) open.conversationId = msg.conversationId || null;
    if (msg.title) open.title = msg.title;
    await db.set({ [K.open(orgId)]: open });
    return;
  }
  const latest = await db.get(K.latest(orgId));
  if (!latest?.fetchedAt || now - latest.fetchedAt > 20000) await refresh(orgId, 'baseline');
  await db.set({
    [K.open(orgId)]: {
      id: `${now}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`,
      conversationId: msg.conversationId || null,
      title: msg.title || null,
      startedAt: now, endedAt: null, active: 1, closed: false, tabId,
    },
  });
}

export async function onTurnEnd(orgId, msg) {
  await turnStarts.get(orgId)?.catch(() => {});
  const open = await db.get(K.open(orgId));
  if (open && !open.endedAt) {
    open.active = Math.max(0, (open.active || 1) - 1);
    if (open.active === 0) open.endedAt = Date.now();
    if (!open.conversationId && msg.conversationId) open.conversationId = msg.conversationId;
    if (msg.title) open.title = msg.title;
    await db.set({ [K.open(orgId)]: open });
  }
  for (const t of turnTimers.get(orgId) || []) clearTimeout(t);
  const lastRead = TURN_READS_MS[TURN_READS_MS.length - 1];
  turnTimers.set(orgId, TURN_READS_MS.map((ms) => setTimeout(async () => {
    await refresh(orgId, 'turn');
    if (ms === lastRead) await closeTurn(orgId);
  }, ms)));
  chrome.alarms.create(`claude-turn:${orgId}`, { when: Date.now() + lastRead + 2000 });
}

export async function closeTurn(orgId) {
  const open = await db.get(K.open(orgId));
  if (open?.endedAt && !open.active && !open.closed) {
    open.closed = true;
    await db.set({ [K.open(orgId)]: open });
  }
}

export async function markSeen(orgId, conversationId, title) {
  await db.set({ [K.seen(orgId)]: { conversationId, title: title || null, at: Date.now() } });
}

// ---------- alerts ----------

function fmt(t) {
  const d = new Date(t);
  const same = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(locale(), same ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

async function notifyLimits(orgId, prev, cur) {
  const s = await getSettings();
  const hist = await db.get(K.hist(orgId), []);
  for (const l of cur.limits) {
    const crossed = [...s.notify.thresholds].reverse().find((t) => l.percent >= t);
    if (crossed) {
      const ids = s.notify.thresholds.filter((t) => t <= crossed).map((t) => `claude|th|${orgId}|${l.key}|${l.resetsAt}|${t}`);
      await fire(s, ids[ids.length - 1], tr('$1: $2% used', limitName(l), Math.round(l.percent)),
        l.resetsAt ? tr('Resets $1.', fmt(l.resetsAt)) : tr('Open TokenPulse for details.'));
      await markFired(ids);
    }
    if (s.notify.reset && prev?.limits) {
      const p = findLimit(prev, l.key);
      if (p && p.percent >= 80 && (windowRolled(p, l) || p.percent - l.percent >= 50)) {
        await fire(s, `claude|rs|${orgId}|${l.key}|${l.resetsAt}`, tr('$1 has reset', limitName(l)), tr('You\'re at $1% now.', Math.round(l.percent)));
      }
    }
    if (s.notify.pace && l.key === 'session' && l.percent >= 40 && paceStatus(l.percent, elapsedPct(l)) === 'ahead') {
      const pts = hist.filter((h) => Number.isFinite(h.session) && h.t >= Date.now() - HOUR).map((h) => ({ t: h.t, v: h.session }));
      pts.push({ t: Date.now(), v: l.percent });
      const proj = projectFull(l, burnRate(pts), Date.now());
      if (proj?.beforeReset) {
        await fire(s, `claude|pace|${orgId}|${l.resetsAt}`, tr('Claude session is ahead of pace'),
          tr('At this rate you hit the limit around $1, before it resets $2.', fmt(proj.at), fmt(l.resetsAt)));
      }
    }
  }
  if (s.notify.pace && cur.pace?.state === 'heads_up' && cur.pace.runsOutAt) {
    const weekly = findLimit(cur, 'weekly');
    await fire(s, `claude|wpace|${orgId}|${weekly?.resetsAt}`, tr('Claude weekly limit is ahead of pace'),
      tr('claude.ai expects it to run out $1$2.', fmt(cur.pace.runsOutAt), weekly?.resetsAt ? tr(', before it resets $1', fmt(weekly.resetsAt)) : ''));
  }
}

async function scheduleResetAlarms(orgId, u) {
  for (const l of u.limits) {
    if (!l.resetsAt || l.resetsAt < Date.now()) continue;
    const name = `claude-reset:${orgId}:${l.key}`;
    const existing = await chrome.alarms.get(name);
    const when = l.resetsAt + 20000;
    if (!existing || Math.abs(existing.scheduledTime - when) > 30000) chrome.alarms.create(name, { when });
  }
}

// ---------- for the interface ----------

export async function snapshot() {
  const orgId = await db.get(K.current);
  const orgs = (await db.get(K.orgs, { list: [] })).list;
  if (!orgId) return { orgId: null, orgs };
  const v = await db.getMany([K.latest(orgId), K.hist(orgId), K.turns(orgId)]);
  return { orgId, orgs, usage: v[K.latest(orgId)], hist: v[K.hist(orgId)] || [], turns: v[K.turns(orgId)] || [] };
}
