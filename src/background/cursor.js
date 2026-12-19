// Cursor (renamed Grok Build in December 2026): plan usage from the cursor.com dashboard.
//
// Cursor has no public usage API for individual plans. Its dashboard asks three endpoints for
// the signed-in person, and TokenPulse asks the same ones through an open cursor.com tab, with the
// page's own sign-in. Field names were checked against a signed-in dashboard on 19 December 2026:
//
//   POST /api/dashboard/get-current-period-usage  {}   planUsage.{total,auto,api}PercentUsed,
//                                                       billingCycleStart/End (ms, as strings)
//   GET  /api/usage-summary                             membershipType, isUnlimited, the cycle as ISO
//   POST /api/dashboard/get-sand-usage-status    {}    cursorPlanName, includedLimitZero, and on
//                                                       plans with a weekly pool usagePercent and
//                                                       nextResetTimestampUtc
//
// Anything missing or malformed is left out rather than guessed.

import * as db from './db.js';
import { viaTab } from './net.js';
import { fire, markFired } from './notify.js';
import { tr, locale } from '../lib/i18n.js';

const PERIOD = '/api/dashboard/get-current-period-usage';
const SUMMARY = '/api/usage-summary';
const POOL = '/api/dashboard/get-sand-usage-status';

const pct = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000 ? v : null);
const time = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string' && /^\d{10,14}$/.test(v)) return Number(v) < 1e12 ? Number(v) * 1000 : Number(v);
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  return null;
};
const word = (v, max = 40) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} .+-]/gu, '').trim().slice(0, max) || null : null);

export function parseCursor(period, summary, pool, now = Date.now()) {
  const plan = period?.planUsage;
  const out = {
    at: now,
    plan: word(pool?.cursorPlanName) || word(summary?.membershipType),
    unlimited: summary?.isUnlimited === true,
    noIncluded: pool?.includedLimitZero === true,
    start: time(period?.billingCycleStart) ?? time(summary?.billingCycleStart),
    end: time(period?.billingCycleEnd) ?? time(summary?.billingCycleEnd),
    total: pct(plan?.totalPercentUsed) ?? pct(summary?.individualUsage?.plan?.totalPercentUsed),
    auto: pct(plan?.autoPercentUsed) ?? pct(summary?.individualUsage?.plan?.autoPercentUsed),
    api: pct(plan?.apiPercentUsed) ?? pct(summary?.individualUsage?.plan?.apiPercentUsed),
    pool: null,
  };
  const pu = pct(pool?.usagePercent);
  const pr = time(pool?.nextResetTimestampUtc);
  if (pu !== null) out.pool = { percent: pu, resetsAt: pr, start: time(pool?.currentPeriodStart), label: word(pool?.grokPlanLabel, 60) };
  if (out.total === null && out.pool === null && !out.plan) return null;
  return out;
}

export async function refreshCursor(settings) {
  const res = await viaTab('cursor', [
    { method: 'POST', path: PERIOD, body: {} },
    { method: 'GET', path: SUMMARY },
    { method: 'POST', path: POOL, body: {} },
  ]);
  if (!res) return null;
  if ([res[PERIOD], res[SUMMARY]].every((r) => r?.status === 401 || r?.status === 403)) {
    await db.set({ 'cursor:usage': { at: Date.now(), error: 'signed-out' } });
    return null;
  }
  const u = parseCursor(res[PERIOD]?.json, res[SUMMARY]?.json, res[POOL]?.json);
  if (!u) return null;
  await db.set({ 'cursor:usage': u });
  await alerts(u, settings);
  return u;
}

const fmt = (t) => new Date(t).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' });

async function alerts(u, s) {
  if (!s?.notify?.thresholds?.length) return;
  const items = [];
  if (u.total !== null && !u.noIncluded) items.push({ id: 'plan', name: tr('Cursor included usage'), percent: u.total, resetsAt: u.end });
  if (u.pool) items.push({ id: 'pool', name: tr('Cursor weekly pool'), percent: u.pool.percent, resetsAt: u.pool.resetsAt });
  for (const it of items) {
    const crossed = [...s.notify.thresholds].reverse().find((t) => it.percent >= t);
    if (crossed) {
      const ids = s.notify.thresholds.filter((t) => t <= crossed).map((t) => `cursor|${it.id}|${it.resetsAt || 'x'}|${t}`);
      await fire(s, ids[ids.length - 1], tr('$1: $2% used', it.name, Math.round(it.percent)), it.resetsAt ? tr('Resets $1.', fmt(it.resetsAt)) : tr('Open TokenPulse for details.'));
      await markFired(ids);
    }
  }
}
