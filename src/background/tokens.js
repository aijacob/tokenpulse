// Token counting for every AI site.
//
// A content script hands over the text of one finished message. It is counted here with
// OpenAI's o200k tokenizer and then dropped: TokenPulse stores the count, never the text.
// To avoid counting the same message twice it keeps a keyed hash (HMAC-SHA-256 with a key that
// never leaves this browser and cannot be exported), so not even the hash can be matched
// against a guessed message elsewhere.

import { countTokens } from '../lib/count.js';
import * as db from './db.js';
import { fire } from './notify.js';
import { budgetPace, dayElapsed } from '../lib/pace.js';
import { byId } from '../lib/providers.js';
import { tr, locale } from '../lib/i18n.js';

const DAY = 24 * 3600 * 1000;
let keyPromise = null;

function hmacKey() {
  if (keyPromise) return keyPromise;
  keyPromise = (async () => {
    const existing = await db.get('secret:hmac');
    if (existing) return existing;
    const key = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    await db.set({ 'secret:hmac': key });
    return key;
  })();
  return keyPromise;
}

async function keyedHash(parts) {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(), new TextEncoder().encode(parts.join('\u0000')));
  return [...new Uint8Array(sig).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const localDay = (t = Date.now()) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const hourKey = (t = Date.now()) => `${localDay(t)}T${String(new Date(t).getHours()).padStart(2, '0')}`;

// Count one message. Returns { tokens, counted } where counted means it was new activity.
export async function countMessage(provider, msg, settings) {
  const text = msg.text.replace(/\s+/g, ' ').trim();
  if (!text) return { tokens: 0, counted: false };
  const id = await keyedHash([provider, msg.chatId || '', msg.role, String(msg.ordinal), text]);
  const known = await db.seenGet(id);
  if (known) return { tokens: known.n, counted: false };

  const tokens = countTokens(text);
  const now = Date.now();
  await db.seenPut(id, { n: tokens, t: now });
  if (!msg.activity) return { tokens, counted: false };

  const dir = msg.role === 'user' ? 'in' : 'out';
  // When a streamed reply was counted part-way, only the difference is new.
  const prior = Number.isFinite(msg.replaces) ? msg.replaces : 0;
  const add = Math.max(0, tokens - prior);
  const isNew = prior === 0;
  await db.update('tok:hours', (h) => {
    const hours = h || {};
    const k = `${hourKey(now)}|${provider}`;
    const row = hours[k] || { in: 0, out: 0, msgs: 0 };
    row[dir] += add;
    if (isNew) row.msgs += 1;
    hours[k] = row;
    return hours;
  }, {});
  if (msg.chatId) {
    await db.update('tok:chats', (c) => {
      const chats = c || {};
      const k = `${provider}|${msg.chatId}`;
      const row = chats[k] || { provider, chatId: msg.chatId, title: null, in: 0, out: 0, msgs: 0, context: 0, first: now };
      row[dir] += add;
      if (isNew) row.msgs += 1;
      row.last = now;
      if (msg.title) row.title = msg.title;
      chats[k] = row;
      return trimChats(chats);
    }, {});
  }
  await checkBudgets(provider, settings);
  return { tokens, counted: add > 0 || isNew };
}

// Chat ids come from the page's address, so the list has a ceiling: the chats used longest ago go first.
const CHATS_MAX = 3000;
function trimChats(chats) {
  const keys = Object.keys(chats);
  if (keys.length <= CHATS_MAX) return chats;
  for (const k of keys.sort((a, b) => (chats[a].last || 0) - (chats[b].last || 0)).slice(0, keys.length - CHATS_MAX)) delete chats[k];
  return chats;
}

export async function setContext(provider, msg) {
  if (!msg.chatId) return;
  await db.update('tok:chats', (c) => {
    const chats = c || {};
    const k = `${provider}|${msg.chatId}`;
    const row = chats[k] || { provider, chatId: msg.chatId, title: null, in: 0, out: 0, msgs: 0, first: Date.now(), last: Date.now() };
    row.context = msg.tokens;
    row.contextMsgs = msg.messages;
    if (msg.title) row.title = msg.title;
    chats[k] = row;
    return trimChats(chats);
  }, {});
}

// ---------- totals ----------

export function totalsFor(hours, fromDay, toDay = localDay()) {
  const by = {};
  for (const [k, v] of Object.entries(hours || {})) {
    const [hk, provider] = k.split('|');
    const day = hk.slice(0, 10);
    if (day < fromDay || day > toDay) continue;
    const r = by[provider] || (by[provider] = { in: 0, out: 0, msgs: 0 });
    r.in += v.in; r.out += v.out; r.msgs += v.msgs;
  }
  return by;
}

export const sum = (by) => Object.values(by).reduce((a, r) => a + r.in + r.out, 0);

async function checkBudgets(provider, settings) {
  if (!settings.notify.budget) return;
  const hours = await db.get('tok:hours', {});
  const today = localDay();
  const by = totalsFor(hours, today);
  const elapsed = dayElapsed(new Date(), settings.activeHours.start, settings.activeHours.end);
  const checks = [];
  if (settings.budgets.daily) checks.push({ id: 'all', name: 'all AIs', spent: sum(by), budget: settings.budgets.daily });
  const per = settings.budgets.perProvider[provider]?.daily;
  if (per) checks.push({ id: provider, name: byId(provider)?.name || provider, spent: (by[provider]?.in || 0) + (by[provider]?.out || 0), budget: per });
  for (const c of checks) {
    const p = budgetPace(c.spent, c.budget, elapsed);
    if (!p) continue;
    const crossed = [...settings.notify.thresholds].reverse().find((t) => p.used >= t);
    if (crossed) {
      await fire(settings, `budget|${c.id}|${today}|${crossed}`, tr('Token budget for $1: $2% used', c.name, Math.round(p.used)),
        tr('$1 of $2 tokens today.', c.spent.toLocaleString(locale()), c.budget.toLocaleString(locale())));
    } else if (p.status === 'ahead' && p.used >= 40) {
      await fire(settings, `budget-pace|${c.id}|${today}`, tr('Ahead of pace on today\'s $1 budget', c.name),
        tr('$1% of the budget used with $2% of your day left.', Math.round(p.used), Math.round(100 - p.elapsed)));
    }
  }
}

export async function prune(retentionDays) {
  const cutoff = Date.now() - retentionDays * DAY;
  const cutDay = localDay(cutoff);
  await db.update('tok:hours', (h) => {
    const hours = h || {};
    for (const k of Object.keys(hours)) if (k.slice(0, 10) < cutDay) delete hours[k];
    return hours;
  }, {});
  await db.update('tok:chats', (c) => {
    const chats = c || {};
    for (const [k, v] of Object.entries(chats)) if ((v.last || 0) < cutoff) delete chats[k];
    return chats;
  }, {});
  // What each Claude reply cost is history too: it holds chat ids and titles.
  for (const key of await db.keys()) {
    if (typeof key !== 'string') continue;
    if (key.startsWith('claude:turns:')) await db.update(key, (t) => (Array.isArray(t) ? t.filter((x) => (x.t || 0) >= cutoff) : null), []);
    else if (key.startsWith('claude:seen:')) await db.update(key, (v) => (v && v.at >= cutoff ? v : null));
    else if (key.startsWith('claude:open:')) await db.update(key, (v) => (v && v.startedAt >= cutoff ? v : null));
  }
  await db.seenPrune(cutoff);
}
