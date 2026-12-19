// Claude's peak hours: on weekdays from 05:00 to 11:00 Pacific time, a 5-hour session drains
// faster on Free, Pro, Max and Team chat plans (claude.ai, desktop, mobile, Cowork). Weekly limits
// don't change. Anthropic announced this in March 2026; its help centre no longer lists the window,
// so the schedule is a setting the person can change.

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

// Is a moment inside a peak window? Used to shade the heatmap.
export function isPeak(t, cfg = DEFAULT_PEAK) {
  return peakWindows(cfg, t - 24 * 60 * MIN, 2).some((w) => t >= w.start && t < w.end);
}
