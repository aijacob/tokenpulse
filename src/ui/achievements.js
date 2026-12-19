// Small badges earned from your own usage. Computed on the spot from the numbers TokenPulse
// already keeps; nothing extra is stored or sent.

import { tr, locale } from '../lib/i18n.js';
import { isPeak } from '../lib/peak.js';
import { dayKey } from './common.js';

const DAY = 864e5;

function hourRows(st, fromDay) {
  const rows = [];
  for (const [k, v] of Object.entries(st.hours || {})) {
    const [hk, p] = k.split('|');
    if (hk.slice(0, 10) < fromDay) continue;
    rows.push({ hk, p, n: v.in + v.out });
  }
  for (const [id, a] of Object.entries(st.agents?.summary?.agents || {})) {
    for (const [hk, r] of Object.entries(a.hours || {})) {
      if (hk.slice(0, 10) < fromDay) continue;
      rows.push({ hk, p: id, n: (r[0] || 0) + (r[1] || 0), agent: true, cacheRead: r[2] || 0, input: r[0] || 0 });
    }
  }
  return rows;
}

const hourOf = (hk) => Number(hk.slice(11, 13));
const timeOf = (hk) => new Date(`${hk.slice(0, 10)}T${hk.slice(11, 13)}:30:00`).getTime();

// Each badge: { id, name, detail, icon, earned, progress (0-1) }
export function achievements(st) {
  const now = st.now;
  const week = dayKey(now - 6 * DAY);
  const today = dayKey(now);
  const rows = hourRows(st, week);
  const weekTotal = rows.reduce((a, r) => a + r.n, 0);
  const out = [];

  // Polyglot: three or more AIs today.
  const todays = new Set(rows.filter((r) => r.hk.startsWith(today) && r.n > 0).map((r) => r.p));
  out.push({ id: 'polyglot', name: tr('Polyglot'), icon: 'polyglot', earned: todays.size >= 3,
    progress: Math.min(1, todays.size / 3), detail: todays.size >= 3 ? tr('$1 AIs used today', todays.size) : tr('$1 of 3 AIs used today', todays.size) });

  // Night owl: a third of the week's tokens between 22:00 and 04:00.
  const night = rows.filter((r) => { const h = hourOf(r.hk); return h >= 22 || h < 4; }).reduce((a, r) => a + r.n, 0);
  const nightShare = weekTotal ? night / weekTotal : 0;
  out.push({ id: 'owl', name: tr('Night owl'), icon: 'moon', earned: weekTotal > 0 && nightShare >= 0.3,
    progress: Math.min(1, nightShare / 0.3), detail: tr('$1% of this week after 22:00', Math.round(nightShare * 100)) });

  // Early bird: a quarter of the week's tokens between 05:00 and 09:00.
  const early = rows.filter((r) => { const h = hourOf(r.hk); return h >= 5 && h < 9; }).reduce((a, r) => a + r.n, 0);
  const earlyShare = weekTotal ? early / weekTotal : 0;
  out.push({ id: 'bird', name: tr('Early bird'), icon: 'sun', earned: weekTotal > 0 && earlyShare >= 0.25,
    progress: Math.min(1, earlyShare / 0.25), detail: tr('$1% of this week before 09:00', Math.round(earlyShare * 100)) });

  // Peak dodger: under 15% of Claude work in Claude's peak hours this week.
  if (st.settings.peak.enabled && (st.enabled.includes('claude') || st.agents?.summary?.agents?.['claude-code']?.found)) {
    const claude = rows.filter((r) => r.p === 'claude' || r.p === 'claude-code');
    const total = claude.reduce((a, r) => a + r.n, 0);
    const inPeak = claude.filter((r) => isPeak(timeOf(r.hk), st.settings.peak)).reduce((a, r) => a + r.n, 0);
    const share = total ? inPeak / total : 1;
    out.push({ id: 'dodger', name: tr('Peak dodger'), icon: 'dodge', earned: total > 0 && share < 0.15,
      progress: total ? Math.min(1, (1 - share) / 0.85) : 0, detail: total ? tr('$1% of Claude use in peak hours this week', Math.round(share * 100)) : tr('Use Claude outside peak hours') });
  }

  // Cache wizard: coding agents read ten times more from cache than fresh input this week.
  const agentRows = rows.filter((r) => r.agent);
  if (agentRows.length) {
    const cache = agentRows.reduce((a, r) => a + r.cacheRead, 0);
    const input = agentRows.reduce((a, r) => a + r.input, 0) || 1;
    const ratio = cache / input;
    out.push({ id: 'cache', name: tr('Cache wizard'), icon: 'cache', earned: ratio >= 10,
      progress: Math.min(1, ratio / 10), detail: tr('$1x more cache reads than fresh input this week', ratio.toFixed(1)) });
  }

  // Million-token day.
  const perDay = {};
  for (const r of rows) perDay[r.hk.slice(0, 10)] = (perDay[r.hk.slice(0, 10)] || 0) + r.n;
  const best = Math.max(0, ...Object.values(perDay));
  out.push({ id: 'million', name: tr('Million-token day'), icon: 'bolt', earned: best >= 1e6,
    progress: Math.min(1, best / 1e6), detail: tr('Best day this week: $1k tokens', Math.round(best / 1000).toLocaleString(locale())) });

  // On-budget streak.
  const budget = st.settings.budgets.daily;
  if (budget) {
    let streak = 0;
    const all = {};
    for (const [k, v] of Object.entries(st.hours || {})) { const d = k.slice(0, 10); all[d] = (all[d] || 0) + v.in + v.out; }
    for (let i = 1; i <= 30; i++) {
      const d = dayKey(now - i * DAY);
      if ((all[d] || 0) <= budget && all[d] !== undefined) streak++;
      else break;
    }
    out.push({ id: 'streak', name: streak ? tr('$1-day budget streak', streak) : tr('Budget streak'), icon: 'streak', earned: streak >= 3,
      progress: Math.min(1, streak / 3), detail: streak ? tr('$1 days in a row within your daily budget', streak) : tr('Stay within your daily budget for three days') });
  }

  // Steady hand: Claude's session never passed 90% this week.
  const hist = st.claude?.hist || [];
  if (hist.length) {
    const weekHist = hist.filter((h) => h.t >= now - 7 * DAY && Number.isFinite(h.session));
    const peakSession = Math.max(0, ...weekHist.map((h) => h.session));
    const enough = weekHist.length > 10;
    const kept = peakSession < 90;
    // Lost once the session passes 90%; the ring shows how much room was left before that.
    out.push({ id: 'steady', name: tr('Steady hand'), icon: 'steady', earned: enough && kept,
      progress: !kept ? 0 : enough ? 1 : weekHist.length / 10,
      detail: kept ? tr('Claude session peaked at $1% this week', Math.round(peakSession)) : tr('Claude session reached $1% this week. Stay under 90% to earn it', Math.round(peakSession)) });
  }

  return out.sort((a, b) => (b.earned - a.earned) || (b.progress - a.progress));
}

// Line icons for the badges, drawn on a 24 by 24 grid.
export const BADGE_ICONS = {
  polyglot: ['M4 6h8M8 4v2M6 6c0 3 2 6 5 7', 'M10 6c-1 3-3 5-6 6', 'M13 20l4-9 4 9M14.5 17h5'],
  moon: ['M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'],
  sun: ['M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', 'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'],
  dodge: ['M3 12h4l2-5 3 10 2-5h7', 'M17 7l3 5-3 5'],
  cache: ['M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6'],
  bolt: ['M13 2L4 14h7l-1 8 9-12h-7z'],
  streak: ['M12 3c1 3 4 4.5 4 8.5a4 4 0 0 1-8 0c0-1.5.5-2.5 1.5-3.5.2 1.5 1 2.3 2 2.5-.5-2.5 0-5 .5-7.5z'],
  steady: ['M3 17l5-5 4 4 8-8', 'M15 8h5v5'],
};
