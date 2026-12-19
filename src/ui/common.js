// Shared pieces for TokenPulse's pages: look, formatting, icons and the meter row.

import { tr, N_, locale, weekday, listOf } from '../lib/i18n.js';
import { localSchedule, nextLocalShift, localZone } from '../lib/peak.js';
import { h, s } from '../lib/dom.js';
import { ACCENTS } from '../lib/settings.js';
import { PACE_TEXT } from '../lib/pace.js';

export const ask = (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra }).catch(() => null);

export function applyLook(settings) {
  const root = document.documentElement;
  if (settings.theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', settings.theme);
  root.classList.toggle('compact', settings.density === 'compact');
  const a = ACCENTS[settings.accent] || ACCENTS.pulse;
  root.style.setProperty('--a', a.a);
  root.style.setProperty('--b', a.b);
  root.style.setProperty('--c', a.c);
}

// A header button that switches between light, dark (charcoal) and following the system.
const THEMES = { system: ['light', 'auto', N_('Matching the system. Switch to light')], light: ['dark', 'sun', N_('Light. Switch to dark')], dark: ['system', 'moon', N_('Dark. Switch to matching the system')] };
export function themeButton(settings, onSaved) {
  const [next, ic, english] = THEMES[settings.theme] || THEMES.system;
  const label = tr(english);
  return h('button', {
    class: 'icon-btn', title: label, 'aria-label': tr('Theme: $1', label),
    onclick: async () => {
      const saved = await ask('ui:set-settings', { settings: { ...settings, theme: next } });
      if (saved) { applyLook(saved); onSaved?.(saved); }
    },
  }, icon(ic));
}

// ---------- numbers and time ----------

export function tokens(n, mode = 'short') {
  if (!Number.isFinite(n)) return '–';
  if (mode === 'full' || n < 1000) return Math.round(n).toLocaleString(locale());
  if (n < 10000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1e6) return `${Math.round(n / 1000)}k`;
  return `${(n / 1e6).toFixed(n < 1e7 ? 2 : 1)}M`;
}

export function pct(n) {
  if (!Number.isFinite(n)) return '–';
  if (n > 0 && n < 1) return '<1';
  return String(Math.round(n));
}

export function pts(n) {
  if (!Number.isFinite(n) || n <= 0) return '0';
  return n < 10 ? String(Math.round(n * 10) / 10) : String(Math.round(n));
}

export function duration(ms) {
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return tr('now');
  const m = Math.round(ms / 60000);
  if (m < 1) return tr('under a minute');
  if (m < 60) return tr('$1 min', m);
  const hr = Math.floor(m / 60), rm = m % 60;
  if (hr < 24) return rm ? tr('$1 h $2 min', hr, rm) : tr('$1 h', hr);
  const d = Math.floor(hr / 24), rh = hr % 24;
  return rh ? tr('$1 d $2 h', d, rh) : tr('$1 d', d);
}

// ---------- Claude peak hours in the person's own time ----------

const hm = (min) => new Date(2023, 0, 2, Math.floor(min / 60), min % 60).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });

// Weekdays as a range when they run on (Mon to Fri, Tue to Sat, Sun to Thu), else a list.
function dayText(days) {
  const set = new Set(days);
  if (set.size === 7) return tr('Every day');
  if (set.size >= 3) {
    for (const first of [1, 2, 3, 4, 5, 6, 0]) {
      if (!set.has(first) || set.has((first + 6) % 7)) continue;
      const run = Array.from({ length: set.size }, (_, i) => (first + i) % 7);
      if (run.every((d) => set.has(d))) return tr('$1 to $2', weekday(first), weekday(run[run.length - 1]));
    }
  }
  return listOf([1, 2, 3, 4, 5, 6, 0].filter((d) => set.has(d)).map(weekday));
}

// "Mon to Fri, 5:00 PM to 11:00 PM" for a localSchedule().
export function scheduleText(groups) {
  return groups.map((g) => (g.nextDay ? tr('$1, $2 to $3 the next day', dayText(g.days), hm(g.start), hm(g.end)) : tr('$1, $2 to $3', dayText(g.days), hm(g.start), hm(g.end)))).join('; ');
}

// A time zone's everyday name in the page's language: "Pacific Time".
export function zoneName(zone) {
  try { return new Intl.DateTimeFormat(locale(), { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value || zone; } catch { return zone.split('/').pop().replace(/_/g, ' '); }
}

// This computer's time zone, as a place and an offset: "Dubai (GMT+4)".
export function zoneText(zone = localZone(), now = Date.now()) {
  const place = zone.split('/').pop().replace(/_/g, ' ');
  let off = '';
  try { off = new Intl.DateTimeFormat(locale(), { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(new Date(now)).find((p) => p.type === 'timeZoneName')?.value || ''; } catch { /* old browser */ }
  return off ? `${place} (${off})` : place;
}

// The peak schedule in this computer's time, and when it moves next because clocks change.
export function peakLocal(cfg, now = Date.now()) {
  const groups = localSchedule(cfg, now);
  if (!groups.length) return null;
  const shift = nextLocalShift(cfg, now);
  const when = shift ? new Date(shift.at).toLocaleDateString(locale(), { day: 'numeric', month: 'long' }) : null;
  return {
    zone: zoneText(localZone(), now),
    text: scheduleText(groups),
    shift: shift && shift.at - now < 120 * 864e5 ? tr('From $1, when clocks change: $2.', when, scheduleText(shift.after)) : null,
  };
}

export function clock(t, now = Date.now()) {
  if (!t) return '';
  const d = new Date(t);
  const time = d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === new Date(now).toDateString()) return time;
  if (d.toDateString() === new Date(now + 864e5).toDateString()) return tr('tomorrow $1', time);
  // Beyond a week a weekday is ambiguous, so give the date.
  if (Math.abs(t - now) > 6 * 864e5) return `${d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })} ${time}`;
  return `${d.toLocaleDateString(locale(), { weekday: 'short' })} ${time}`;
}

export function ago(t, now = Date.now()) {
  if (!t) return 'never';
  const sec = Math.round((now - t) / 1000);
  if (sec < 45) return 'just now';
  if (sec < 3600) return tr('$1 min ago', Math.round(sec / 60));
  return clock(t, now);
}

export function money(minor, currency = 'USD') {
  if (!Number.isFinite(minor)) return '–';
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100); } catch { return `${(minor / 100).toFixed(2)} ${currency}`; }
}

export const dayKey = (t = Date.now()) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ---------- icons (lucide-style, 1.5 stroke) ----------

const ICONS = {
  refresh: ['M3 12a9 9 0 0 1 15.5-6.2L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-15.5 6.2L3 16', 'M3 21v-5h5'],
  panel: ['M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M15 3v18'],
  chart: ['M3 3v18h18', 'M7 15l4-4 3 3 5-6'],
  settings: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8', 'M16 5v4', 'M10 15v4'],
  external: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
  up: ['M12 19V5', 'M5 12l7-7 7 7'],
  down: ['M12 5v14', 'M19 12l-7 7-7-7'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  check: ['M20 6 9 17l-5-5'],
  overview: ['M12 3a9 9 0 1 0 9 9', 'M12 7a5 5 0 1 0 5 5', 'M12 11v1'],
  limits: ['M4 18a8 8 0 1 1 16 0', 'M12 18l4-6'],
  tokens: ['M4 19h16', 'M7 15V9', 'M12 15V5', 'M17 15v-4'],
  agents: ['M4 5h16v11H4z', 'M8 20h8', 'M8 9l2 2-2 2', 'M13 13h3'],
  lock: ['M6 11h12v9H6z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  sun: ['M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z', 'M12 2v2', 'M12 20v2', 'M4.9 4.9l1.4 1.4', 'M17.7 17.7l1.4 1.4', 'M2 12h2', 'M20 12h2', 'M4.9 19.1l1.4-1.4', 'M17.7 6.3l1.4-1.4'],
  moon: ['M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'],
  auto: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', 'M12 3v18', 'M12 7h3.5', 'M12 11h5', 'M12 15h5', 'M12 19h1.5'],
};

export function icon(name) {
  return s('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    ...(ICONS[name] || []).map((d) => s('path', { d })));
}

let gradId = 0;
// The TokenPulse mark: the pulse line through a ring, drawn in the accent colours.
export function logo(size = 22) {
  const id = `tpg${++gradId}`;
  return s('svg', { viewBox: '0 0 32 32', width: size, height: size, class: 'logo', 'aria-hidden': 'true' },
    s('defs', {}, s('linearGradient', { id, x1: '0', x2: '1', y1: '0', y2: '0' },
      s('stop', { offset: '0', style: { stopColor: 'var(--a)' } }),
      s('stop', { offset: '.55', style: { stopColor: 'var(--b)' } }),
      s('stop', { offset: '1', style: { stopColor: 'var(--c)' } }))),
    s('circle', { cx: 16, cy: 16, r: 10.5, fill: 'none', stroke: `url(#${id})`, 'stroke-width': 1.6 }),
    s('path', { class: 'ecg-base', d: 'M2 16h8.5l2-5 3 11 2.6-13 2.4 7H30', fill: 'none', stroke: `url(#${id})`, 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    s('path', { class: 'ecg', pathLength: 100, d: 'M2 16h8.5l2-5 3 11 2.6-13 2.4 7H30', fill: 'none', stroke: `url(#${id})`, 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

// ---------- meters ----------

// One limit as a labelled bar with its pace tick and a meta line.
// m: { name, value, percent, elapsed, level, resetText, pace, note }
export function meterRow(m) {
  // A count with no known total (ChatGPT's features) has no bar.
  const bar = m.percent == null ? null : h('div', { class: `bar ${m.level || 'ok'}` },
    h('div', { class: 'fill', style: { width: `${Math.min(100, Math.max(0, m.percent || 0))}%` } }));
  if (bar && Number.isFinite(m.elapsed)) {
    bar.append(h('div', { class: 'tick', style: { left: `${m.elapsed}%` }, title: tr('Even pace: $1% of the window has passed', Math.round(m.elapsed)) }));
  }
  const pace = m.pace && PACE_TEXT[m.pace] && m.pace !== 'unknown'
    ? h('span', { class: `pace pace-${m.pace}`, title: PACE_TEXT[m.pace].detail }, PACE_TEXT[m.pace].label) : null;
  return h('div', { class: 'meter' },
    h('div', { class: 'mhead' },
      h('span', { class: 'mname' }, m.dot ? h('span', { class: 'dot', style: { '--pc': `var(--p-${m.dot})` } }) : null, m.name),
      h('span', { class: 'mval num' }, m.value)),
    bar,
    h('div', { class: 'mmeta' }, h('span', { class: 'muted' }, m.resetText || ''), pace),
    m.note ? h('p', { class: 'mnote muted' }, m.note) : null);
}

export function seg(name, value, options, onPick) {
  return h('div', { class: 'seg', role: 'group', 'aria-label': name },
    options.map(([v, label]) => h('button', {
      'aria-pressed': String(v === value),
      onclick: () => onPick(v),
    }, label)));
}

export { chatUrl } from '../lib/providers.js';

// ---------- tooltip ----------

let tipEl = null;
export function tip(target, content) {
  // content: a function returning nodes, so it is built fresh with the latest numbers.
  const show = (x, y) => {
    if (!tipEl) {
      tipEl = h('div', { class: 'tip', role: 'tooltip' });
      document.body.append(tipEl);
    }
    tipEl.replaceChildren(...[content()].flat().filter(Boolean));
    tipEl.classList.add('on');
    const r = tipEl.getBoundingClientRect();
    const left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x + 12));
    const top = y - r.height - 12 < 8 ? y + 16 : y - r.height - 12;
    tipEl.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };
  target.addEventListener('pointermove', (e) => show(e.clientX, e.clientY));
  target.addEventListener('pointerleave', () => tipEl?.classList.remove('on'));
  target.addEventListener('focus', () => { const r = target.getBoundingClientRect(); show(r.left + r.width / 2, r.top); });
  target.addEventListener('blur', () => tipEl?.classList.remove('on'));
  return target;
}
export const hideTip = () => tipEl?.classList.remove('on');

// ---------- the beating logo ----------

// The mark's pulse runs faster as you go further ahead of pace: calm when you have room,
// quick when you are burning through a limit. Reduced motion keeps it still.
export function beatingLogo(size, pace) {
  const el = logo(size);
  const speed = { behind: 2.6, ontrack: 2, unknown: 2.4, ahead: 1.1, done: 0.7 }[pace] || 2.2;
  el.classList.add('beat');
  el.style.setProperty('--beat', `${speed}s`);
  el.dataset.pace = pace || 'unknown';
  return el;
}

// ---------- activity rings ----------

// rings: [{ id, name, percent, elapsed, color, pace, sub }]; the first is the outer ring.
export function rings(list, { size = 168, stroke = 11, gap = 4, onFocus, animate = true } = {}) {
  const c = size / 2;
  const svg = s('svg', { class: 'rings', viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img', 'aria-label': list.map((r) => tr('$1 $2 percent', r.name, Math.round(r.percent))).join(', ') });
  list.forEach((r, i) => {
    const rad = c - stroke / 2 - i * (stroke + gap);
    if (rad < stroke) return;
    const len = 2 * Math.PI * rad;
    const p = Math.max(0, Math.min(100, r.percent));
    const g = s('g', { class: 'ring', dataset: { id: r.id }, tabindex: 0, role: 'button', 'aria-label': `${r.name}: ${Math.round(r.percent)}%` },
      s('circle', { class: 'rtrack', cx: c, cy: c, r: rad, style: { stroke: `color-mix(in srgb, ${r.color} 22%, transparent)`, strokeWidth: stroke } }),
      s('circle', { class: 'rfill', cx: c, cy: c, r: rad, style: { stroke: r.color, strokeWidth: stroke, strokeDasharray: `${len}`, strokeDashoffset: `${animate ? len : len * (1 - p / 100)}`, '--to': `${len * (1 - p / 100)}` }, transform: `rotate(-90 ${c} ${c})` }));
    if (Number.isFinite(r.elapsed)) {
      const a = (r.elapsed / 100) * 2 * Math.PI - Math.PI / 2;
      const x1 = c + (rad - stroke / 2 - 1) * Math.cos(a), y1 = c + (rad - stroke / 2 - 1) * Math.sin(a);
      const x2 = c + (rad + stroke / 2 + 1) * Math.cos(a), y2 = c + (rad + stroke / 2 + 1) * Math.sin(a);
      g.append(s('line', { class: 'rtick', x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1) }));
    }
    if (onFocus) {
      g.addEventListener('pointerenter', () => onFocus(r.id));
      g.addEventListener('focus', () => onFocus(r.id));
      g.addEventListener('click', () => onFocus(r.id, true));
    }
    svg.append(g);
  });
  // Draw the rings in on the next frame, so the fill animates from empty.
  if (animate) requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const f of svg.querySelectorAll('.rfill')) f.style.strokeDashoffset = f.style.getPropertyValue('--to');
  }));
  return svg;
}
