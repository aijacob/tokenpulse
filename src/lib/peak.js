// Claude's peak hours: on weekdays from 05:00 to 11:00 Pacific time, the 5-hour session limit runs
// out faster on Free, Pro and Max chat. Weekly limits don't change. Anthropic announced this on X on
// 26 March 2026 and has not put it in its help centre, so the schedule is a setting the person can
// change. Sources are listed in PEAK_FACTS below.
import { N_ } from './i18n.js';

export const DEFAULT_PEAK = {
  enabled: true,
  timeZone: 'America/Los_Angeles',
  days: [1, 2, 3, 4, 5], // Monday to Friday, in the schedule's own time zone
  start: '05:00',
  end: '11:00',
};

const MIN = 60 * 1000;

// Wall-clock parts of a moment in a time zone.
function partsIn(t, timeZone) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', weekday: 'short',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, wd };
}

// The UTC moment for a wall-clock time in a time zone. Two passes handle daylight saving.
function zonedToUtc(y, mo, d, h, mi, timeZone) {
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const p = partsIn(guess, timeZone);
    const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    guess += Date.UTC(y, mo - 1, d, h, mi) - asUtc;
  }
  return guess;
}

const toMin = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + (m || 0);
};

// Peak windows that touch [from, from + spanDays), as [{ start, end }] in UTC milliseconds.
export function peakWindows(cfg = DEFAULT_PEAK, from = Date.now(), spanDays = 8) {
  if (!cfg?.enabled) return [];
  const out = [];
  const sMin = toMin(cfg.start), eMin = toMin(cfg.end);
  for (let i = -1; i < spanDays; i++) {
    const p = partsIn(from + i * 24 * 60 * MIN, cfg.timeZone);
    if (!cfg.days.includes(p.wd)) continue;
    const start = zonedToUtc(p.y, p.mo, p.d, Math.floor(sMin / 60), sMin % 60, cfg.timeZone);
    let end = zonedToUtc(p.y, p.mo, p.d, Math.floor(eMin / 60), eMin % 60, cfg.timeZone);
    if (end <= start) end += 24 * 60 * MIN;
    if (!out.some((w) => w.start === start)) out.push({ start, end });
  }
  return out.sort((a, b) => a.start - b.start);
}

// { active, start, end, next } where next is the next window if not active.
export function peakNow(cfg = DEFAULT_PEAK, now = Date.now()) {
  const wins = peakWindows(cfg, now, 8);
  const cur = wins.find((w) => now >= w.start && now < w.end);
  if (cur) return { active: true, start: cur.start, end: cur.end, next: null };
  const next = wins.find((w) => w.start > now) || null;
  return { active: false, start: null, end: null, next };
}

// The time zone of this computer, which every time TokenPulse shows is in.
export function localZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

// Minutes a time zone is ahead of UTC at a moment.
function offsetIn(t, timeZone) {
  const p = partsIn(t, timeZone);
  return Math.round((Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Math.floor(t / MIN) * MIN) / MIN);
}

// The schedule as it falls in another time zone over the coming week: the announced days can move
// to other weekdays and past midnight. [{ days: [weekday...], start, end, nextDay }] with start and
// end in minutes after midnight, weekdays as in Date.getDay(), in the order they come.
export function localSchedule(cfg = DEFAULT_PEAK, now = Date.now(), zone = localZone()) {
  if (!cfg?.enabled || !cfg.days?.length) return [];
  const groups = new Map();
  for (const w of peakWindows(cfg, now, 8)) {
    if (w.start < now - 24 * 60 * MIN || w.start >= now + 6 * 24 * 60 * MIN + 23 * 60 * MIN) continue;
    const a = partsIn(w.start, zone), b = partsIn(w.end, zone);
    const nextDay = b.wd !== a.wd;
    const key = `${a.h * 60 + a.mi}-${b.h * 60 + b.mi}-${nextDay}`;
    if (!groups.has(key)) groups.set(key, { days: [], start: a.h * 60 + a.mi, end: b.h * 60 + b.mi, nextDay });
    const g = groups.get(key);
    if (!g.days.includes(a.wd)) g.days.push(a.wd);
  }
  return [...groups.values()];
}

// When the schedule next moves in this time zone, because one of the two zones changes its clocks
// (Pacific time does in March and November, Dubai never does). { at, after } or null within a year.
export function nextLocalShift(cfg = DEFAULT_PEAK, now = Date.now(), zone = localZone()) {
  if (!cfg?.enabled) return null;
  const DAY = 24 * 60 * MIN;
  const gap = (t) => offsetIn(t, zone) - offsetIn(t, cfg.timeZone);
  const g0 = gap(now);
  for (let d = 1; d <= 370; d++) {
    if (gap(now + d * DAY) === g0) continue;
    // Narrow it to the hour, then report the first peak window that falls after it.
    let lo = now + (d - 1) * DAY, hi = now + d * DAY;
    while (hi - lo > 60 * MIN) { const mid = Math.floor((lo + hi) / 2); if (gap(mid) === g0) lo = mid; else hi = mid; }
    const first = peakWindows(cfg, hi, 8).find((w) => w.start >= hi);
    return first ? { at: first.start, after: localSchedule(cfg, first.start, zone) } : null;
  }
  return null;
}

// Is a moment inside a peak window? Used to shade the heatmap.
export function isPeak(t, cfg = DEFAULT_PEAK) {
  return peakWindows(cfg, t - 24 * 60 * MIN, 2).some((w) => t >= w.start && t < w.end);
}

// What each AI maker has said about peak hours, and nothing more. Checked 19 December 2026.
// Only Claude has a published schedule. Every other AI here has none, which TokenPulse shows as
// "None published" instead of guessing.
export const PEAK_FACTS = {
  claude: {
    published: true,
    effect: N_('Free, Pro and Max chat: the 5-hour session limit runs out faster. Weekly limits are not affected. Claude Code on Pro and Max has been exempt since 6 May 2026, and verified Ultra accounts have no 5-hour limit.'),
    sources: [
      { label: 'Anthropic, on X, 26 March 2026', url: 'https://x.com/trq212/status/2037254607001559305' },
      { label: 'Anthropic news, 6 May 2026', url: 'https://www.anthropic.com/news/higher-limits-spacex' },
      { label: 'Claude Help Center, Ultra plan', url: 'https://support.claude.com/en/articles/17728952-what-is-the-ultra-plan' },
    ],
  },
};
