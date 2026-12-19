// Turns claude.ai's /usage response into one stable shape.
//
// claude.ai has shipped two response formats. The newer one has a `limits` array of
// { kind, percent, resets_at, scope }. The older one has top-level keys such as
// five_hour and seven_day, each { utilization, resets_at }. Both are read here so the
// rest of the extension never has to care which one it got.

import { tr, N_ } from './i18n.js';

export const HOUR = 60 * 60 * 1000;
export const WEEK = 7 * 24 * HOUR;
const SESSION_WINDOW = 5 * HOUR;

// How far ahead of an even pace a limit may run before it counts as "ahead of pace".
// Keeps a fresh window from flagging on its first message.
const PACE_MARGIN = 5;

// A limit's own label in the person's language ("Current session", "Weekly, Opus").
export function limitLabel(l) {
  const m = /^Weekly, (.+)$/.exec(l?.label || '');
  if (m && m[1] !== 'all models') return tr('Weekly, $1', m[1]);
  return tr(l?.label || '');
}

// A Claude limit's name in the person's language, for alerts and the badge.
export function limitName(l) {
  if (!l) return '';
  if (l.key === 'session') return tr('Claude session');
  if (l.key === 'weekly') return tr('Claude weekly limit');
  const m = /^Weekly, (.+)$/.exec(l.label || '');
  return m ? tr('Claude weekly limit, $1', m[1]) : tr('Claude $1', tr(l.label || ''));
}

const OLD_KEYS = {
  five_hour: { key: 'session', label: N_('Current session'), windowMs: SESSION_WINDOW },
  seven_day: { key: 'weekly', label: N_('Weekly, all models'), windowMs: WEEK },
  seven_day_sonnet: { key: 'weekly_sonnet', label: 'Weekly, Sonnet', windowMs: WEEK },
  seven_day_opus: { key: 'weekly_opus', label: 'Weekly, Opus', windowMs: WEEK },
  seven_day_cowork: { key: 'weekly_cowork', label: 'Weekly, Cowork', windowMs: WEEK },
};

const toTime = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v; // unix seconds or ms
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};

const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function fromNewFormat(entries) {
  const limits = [];
  for (const e of entries) {
    const percent = Number(e?.percent ?? e?.utilization);
    if (!Number.isFinite(percent)) continue;
    const resetsAt = toTime(e.resets_at);
    if (e.kind === 'session') {
      limits.push({ key: 'session', label: 'Current session', percent, resetsAt, windowMs: SESSION_WINDOW });
    } else if (e.kind === 'weekly_all') {
      limits.push({ key: 'weekly', label: 'Weekly, all models', percent, resetsAt, windowMs: WEEK });
    } else if (e.kind === 'weekly_scoped') {
      const model = e.scope?.model?.display_name || e.scope?.name || 'one model';
      limits.push({
        key: 'weekly_' + String(model).toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        label: `Weekly, ${model}`,
        percent,
        resetsAt,
        windowMs: WEEK,
      });
    } else if (e.kind) {
      // A kind this version does not know yet. Show it rather than drop it.
      limits.push({
        key: String(e.kind),
        label: titleCase(String(e.kind).replace(/_/g, ' ')),
        percent,
        resetsAt,
        windowMs: null,
      });
    }
  }
  return limits;
}

function fromOldFormat(raw) {
  const limits = [];
  for (const [name, value] of Object.entries(raw || {})) {
    if (!value || typeof value !== 'object') continue;
    const percent = Number(value.utilization);
    if (!Number.isFinite(percent)) continue;
    const known = OLD_KEYS[name];
    if (known) {
      limits.push({ ...known, percent, resetsAt: toTime(value.resets_at) });
    } else if (/^(five_hour|seven_day)/.test(name)) {
      limits.push({
        key: name,
        label: titleCase(name.replace(/_/g, ' ')),
        percent,
        resetsAt: toTime(value.resets_at),
        windowMs: name.startsWith('five_hour') ? SESSION_WINDOW : WEEK,
      });
    }
  }
  return limits;
}

const ORDER = ['session', 'weekly'];
const sortLimits = (a, b) => {
  const ia = ORDER.indexOf(a.key), ib = ORDER.indexOf(b.key);
  if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  return a.label.localeCompare(b.label);
};

export function parseUsage(raw, creditsRaw = null) {
  if (!raw || typeof raw !== 'object') return null;

  const limits = (Array.isArray(raw.limits) && raw.limits.length
    ? fromNewFormat(raw.limits)
    : fromOldFormat(raw)).sort(sortLimits);

  // Extra usage (paid overage). Newer responses use `spend`, older ones `extra_usage`.
  // Amounts are in minor units (cents).
  let extra = null;
  const spend = raw.spend;
  if (spend?.enabled) {
    extra = {
      used: spend.used?.amount_minor ?? 0,
      limit: spend.limit?.amount_minor ?? spend.cap?.money?.amount_minor ?? null,
      currency: spend.used?.currency || spend.limit?.currency || 'USD',
    };
  } else if (raw.extra_usage?.is_enabled) {
    extra = {
      used: raw.extra_usage.used_credits ?? 0,
      limit: raw.extra_usage.monthly_limit ?? null,
      currency: raw.extra_usage.currency || 'USD',
    };
  }
  if (extra && creditsRaw && Number.isFinite(Number(creditsRaw.amount))) {
    extra.balance = Number(creditsRaw.amount);
  }

  // claude.ai's own projection for the all-models weekly limit, sent when asked with ?pace=1.
  const pace = raw.pace?.state
    ? { state: raw.pace.state, runsOutAt: toTime(raw.pace.runs_out_at) }
    : null;

  return { limits, extra, pace };
}

export function findLimit(usage, key) {
  return usage?.limits?.find((l) => l.key === key) || null;
}

// The limit that decides whether you can send right now: the 5-hour session where the plan
// has one, otherwise the fullest weekly limit.
export function primaryLimit(usage) {
  if (!usage?.limits?.length) return null;
  return findLimit(usage, 'session')
    || usage.limits.reduce((a, b) => (b.percent > a.percent ? b : a));
}

// Share of the limit's window already gone, 0 to 100. Null when there is no window to measure.
export function elapsedPct(limit, now = Date.now()) {
  if (!limit?.windowMs || !limit.resetsAt || limit.resetsAt <= now) return null;
  return Math.min(100, Math.max(0, (1 - (limit.resetsAt - now) / limit.windowMs) * 100));
}

export function aheadOfPace(limit, usage, now = Date.now()) {
  if (limit?.key === 'weekly' && usage?.pace) return usage.pace.state === 'heads_up';
  const elapsed = elapsedPct(limit, now);
  return elapsed !== null && limit.percent - elapsed >= PACE_MARGIN;
}

export function level(limit, usage, now = Date.now()) {
  if (!limit) return 'none';
  if (limit.percent >= 90) return 'danger';
  if (limit.percent >= 75 || aheadOfPace(limit, usage, now)) return 'warn';
  return 'ok';
}

// Did this limit start a new window between two readings?
export function windowRolled(prev, cur) {
  if (!prev || !cur) return false;
  if (prev.resetsAt && cur.resetsAt && cur.resetsAt - prev.resetsAt > 60 * 1000) return true;
  if (prev.resetsAt && !cur.resetsAt && cur.percent < prev.percent) return true;
  return false;
}

// Percentage points used between two readings of the same limit.
export function delta(prev, cur) {
  if (!cur) return 0;
  if (!prev) return 0;
  if (windowRolled(prev, cur)) return Math.max(0, cur.percent);
  return Math.max(0, cur.percent - prev.percent);
}

// Burn rate in percentage points per hour, from history points [{t, v}] inside the current window.
// Uses the readings from the last `spanMs`; needs at least two readings that differ in time.
export function burnRate(points, now = Date.now(), spanMs = HOUR) {
  let recent = points.filter((p) => p.t >= now - spanMs && Number.isFinite(p.v));
  // A drop means the window reset in between; only the readings after it describe this window.
  for (let i = recent.length - 1; i > 0; i--) if (recent[i].v < recent[i - 1].v) { recent = recent.slice(i); break; }
  if (recent.length < 2) return null;
  const first = recent[0], last = recent[recent.length - 1];
  const hours = (last.t - first.t) / HOUR;
  if (hours < 1 / 12) return null; // under five minutes of data says nothing
  const rate = (last.v - first.v) / hours;
  return rate > 0 ? rate : 0;
}

// When a limit fills at the given rate. Returns { at, beforeReset } or null.
export function projectFull(limit, ratePerHour, now = Date.now()) {
  if (!limit || !ratePerHour || ratePerHour <= 0) return null;
  const remaining = 100 - limit.percent;
  if (remaining <= 0) return { at: now, beforeReset: true };
  const at = now + (remaining / ratePerHour) * HOUR;
  return { at, beforeReset: !limit.resetsAt || at < limit.resetsAt };
}
