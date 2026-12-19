// TokenPulse settings: the defaults, and a merge that keeps unknown or malformed values out.

import { CODES, N_ } from './i18n.js';
import { DEFAULT_PEAK } from './peak.js';
import { PROVIDER_IDS } from './providers.js';

export const SECTIONS = [
  { id: 'limits', name: N_('Limit rings'), hint: N_('One ring per limit, with your pace') },
  { id: 'tokens', name: N_('Today and this week'), hint: N_('Token totals compared with yesterday and last week') },
  { id: 'pulse', name: N_('Pulse'), hint: N_('Your last 24 hours as a pulse line, hover for details') },
  { id: 'agents', name: N_('Coding agents'), hint: N_('Claude Code, Codex and Gemini CLI on this computer') },
  { id: 'achievements', name: N_('Achievements'), hint: N_('Badges earned from your own usage') },
  { id: 'chats', name: N_('Heaviest chats'), hint: N_('The conversations that used the most') },
  { id: 'peak', name: N_('Peak hours'), hint: N_('When Claude sessions drain faster') },
];

export const ACCENTS = {
  pulse: { name: N_('Pulse'), a: '#3EC6F5', b: '#8B5CF6', c: '#F062B8' },
  cyan: { name: N_('Cyan'), a: '#3EC6F5', b: '#3EC6F5', c: '#3EC6F5' },
  violet: { name: N_('Violet'), a: '#8B5CF6', b: '#8B5CF6', c: '#8B5CF6' },
  pink: { name: N_('Pink'), a: '#F062B8', b: '#F062B8', c: '#F062B8' },
  mint: { name: N_('Mint'), a: '#3ED6A0', b: '#3ED6A0', c: '#3ED6A0' },
};

export const BADGE_SOURCES = [
  { id: 'auto', name: N_('Automatic: Claude session if on, otherwise tokens today') },
  { id: 'claude-session', name: N_('Claude 5-hour session') },
  { id: 'claude-weekly', name: N_('Claude weekly limit') },
  { id: 'claude-tightest', name: N_('Whichever Claude limit is fullest') },
  { id: 'grok', name: N_('Grok queries used, fullest model') },
  { id: 'codex-primary', name: N_('Codex 5-hour limit') },
  { id: 'codex-secondary', name: N_('Codex weekly limit') },
  { id: 'agents-today', name: N_('Coding agent tokens today') },
  { id: 'tokens-today', name: N_('Tokens today, all AIs') },
  { id: 'budget', name: N_('Daily token budget used') },
  { id: 'rotate', name: N_('Take turns: every limit you have, one at a time') },
  { id: 'off', name: N_('No badge') },
];

export const DEFAULT_SETTINGS = {
  language: 'auto',           // auto: the browser's language, or one of CODES in lib/i18n.js
  theme: 'system',            // system | light | dark
  accent: 'pulse',            // key of ACCENTS
  density: 'comfortable',     // comfortable | compact
  numbers: 'short',           // short (18.4k) | full (18,412)
  privacy: false,             // hide chat titles and project names, e.g. while sharing your screen
  sections: SECTIONS.map((s) => ({ id: s.id, on: true })),
  pill: {
    show: true,
    size: 'regular',          // regular | small
    opacity: 100,             // 40 to 100
    items: { limits: true, resets: true, pace: true, chat: true, context: true, today: true, peak: true, lastReply: true, draft: true, replies: true },
    placement: 'composer',    // composer: a bar in the message box | floating: the draggable pill
    sidebar: true,            // a usage section in the site's left panel (Claude and ChatGPT)
    sideCollapsed: false,     // that section folded down to its heading
    topMeter: true,           // this chat's token count at the top of the page
    fullContext: true,        // on claude.ai, also count files, tool results and project knowledge Claude reads each turn
    look: 'site',             // site: match the AI site's own colours and font | app: TokenPulse's theme
    hideOn: [],               // provider ids where the pill stays hidden
    pos: null,
  },
  badge: 'auto',
  notify: {
    thresholds: [75, 90],
    reset: true,
    pace: true,
    budget: true,
    peakBefore: 15,           // minutes before peak starts, 0 for off
    peakEnd: true,
    quiet: { on: false, start: 1380, end: 420 }, // no notifications 23:00 to 07:00
    leftover: { on: true, hours: 12, below: 50 }, // a weekly limit resets soon with most of it unused
    longChat: { on: true, at: 100000 },             // a chat passes this many tokens on the page
    status: false,            // an AI service reports an outage (needs the status permission)
  },
  status: { on: false },      // check status.claude.com and status.openai.com
  cost: {
    show: true,               // API-equivalent cost of coding agent usage
    prices: [],               // [{ match, in, out, cacheRead, cacheWrite }] in USD per million tokens
    currency: { code: 'USD', rate: 1 }, // show costs in another currency, at a rate you set (1 USD = rate)
  },
  peak: DEFAULT_PEAK,
  budgets: {
    daily: null,              // tokens per day across all AIs, null for none
    weekly: null,
    perProvider: {},          // { chatgpt: { daily: 200000 } }
  },
  activeHours: { start: 480, end: 1440 },
  retentionDays: 60,
  pollMinutes: 5,
  agents: {
    codexLimits: true,        // ask the Codex app for its plan limits
    projectNames: true,       // show project folder names from agent logs
    days: 30,                 // how far back to read agent logs
  },
  recap: { on: false, at: 1260 }, // a daily summary notification, 21:00 by default
};

const clampInt = (v, min, max, d) => (Number.isFinite(+v) ? Math.min(max, Math.max(min, Math.round(+v))) : d);
const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);
const posInt = (v) => (v == null || v === '' ? null : Number.isFinite(+v) && +v > 0 ? Math.round(+v) : null);
const timeStr = (v, d) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);

function currencyOf(c) {
  const code = typeof c?.code === 'string' ? c.code.trim().toUpperCase() : 'USD';
  let ok = /^[A-Z]{3}$/.test(code);
  if (ok) { try { new Intl.NumberFormat('en', { style: 'currency', currency: code }); } catch { ok = false; } }
  if (!ok || code === 'USD') return { code: 'USD', rate: 1 };
  const rate = Number(c?.rate);
  return { code, rate: Number.isFinite(rate) && rate > 0 && rate < 1e6 ? Math.round(rate * 1e6) / 1e6 : 1 };
}

// Merge stored or incoming settings over the defaults, value by value, rejecting anything odd.
export function normalize(input) {
  const i = input && typeof input === 'object' ? input : {};
  const d = DEFAULT_SETTINGS;
  const out = structuredClone(d);

  out.language = pick(i.language, ['auto', ...CODES], d.language);
  out.theme = pick(i.theme, ['system', 'light', 'dark'], d.theme);
  out.accent = pick(i.accent, Object.keys(ACCENTS), d.accent);
  out.density = pick(i.density, ['comfortable', 'compact'], d.density);
  out.numbers = pick(i.numbers, ['short', 'full'], d.numbers);
  out.privacy = i.privacy === true;
  out.agents = {
    codexLimits: i.agents?.codexLimits !== false,
    projectNames: i.agents?.projectNames !== false,
    days: [7, 14, 30, 60, 90].includes(+i.agents?.days) ? +i.agents.days : d.agents.days,
  };
  out.recap = { on: i.recap?.on === true, at: clampInt(i.recap?.at, 0, 1439, d.recap.at) };

  if (Array.isArray(i.sections)) {
    const known = SECTIONS.map((s) => s.id);
    const seen = new Set();
    const list = [];
    for (const s of i.sections) {
      if (s && known.includes(s.id) && !seen.has(s.id)) { seen.add(s.id); list.push({ id: s.id, on: s.on !== false }); }
    }
    for (const id of known) if (!seen.has(id)) list.push({ id, on: true });
    out.sections = list;
  }

  const p = i.pill || {};
  out.pill.show = p.show !== false;
  out.pill.size = pick(p.size, ['regular', 'small'], d.pill.size);
  out.pill.opacity = clampInt(p.opacity, 40, 100, d.pill.opacity);
  out.pill.look = pick(p.look, ['site', 'app'], d.pill.look);
  out.pill.placement = pick(p.placement, ['composer', 'floating'], d.pill.placement);
  out.pill.sidebar = p.sidebar !== false;
  out.pill.sideCollapsed = p.sideCollapsed === true;
  out.pill.topMeter = p.topMeter !== false;
  out.pill.fullContext = p.fullContext !== false;
  for (const k of Object.keys(d.pill.items)) out.pill.items[k] = p.items?.[k] !== false;
  out.pill.hideOn = Array.isArray(p.hideOn) ? p.hideOn.filter((x) => PROVIDER_IDS.includes(x)) : [];
  out.pill.pos = p.pos && Number.isFinite(p.pos.x) && Number.isFinite(p.pos.y)
    ? { x: Math.round(p.pos.x), y: Math.round(p.pos.y) } : null;

  out.badge = pick(i.badge, BADGE_SOURCES.map((b) => b.id), d.badge);

  const n = i.notify || {};
  out.notify.thresholds = Array.isArray(n.thresholds)
    ? [...new Set(n.thresholds.map((x) => clampInt(x, 1, 100, null)).filter(Boolean))].sort((a, b) => a - b)
    : d.notify.thresholds;
  out.notify.reset = n.reset !== false;
  out.notify.pace = n.pace !== false;
  out.notify.budget = n.budget !== false;
  out.notify.peakBefore = clampInt(n.peakBefore, 0, 120, d.notify.peakBefore);
  out.notify.peakEnd = n.peakEnd !== false;
  out.notify.leftover = {
    on: n.leftover?.on !== false,
    hours: clampInt(n.leftover?.hours, 1, 72, d.notify.leftover.hours),
    below: clampInt(n.leftover?.below, 5, 95, d.notify.leftover.below),
  };
  out.notify.status = n.status === true;
  out.notify.longChat = { on: n.longChat?.on !== false, at: [50000, 100000, 150000, 200000, 300000].includes(n.longChat?.at) ? n.longChat.at : d.notify.longChat.at };
  out.status = { on: i.status?.on === true };
  const money = (v) => (Number.isFinite(+v) && +v >= 0 && +v < 10000 ? Math.round(+v * 10000) / 10000 : 0);
  out.cost = {
    show: i.cost?.show !== false,
    prices: (Array.isArray(i.cost?.prices) ? i.cost.prices : [])
      .filter((r) => r && typeof r.match === 'string' && /^[A-Za-z0-9._:\/-]{2,60}$/.test(r.match.trim()))
      .slice(0, 30)
      .map((r) => ({ match: r.match.trim(), in: money(r.in), out: money(r.out), cacheRead: money(r.cacheRead), cacheWrite: money(r.cacheWrite) })),
    currency: currencyOf(i.cost?.currency),
  };
  out.notify.quiet = {
    on: n.quiet?.on === true,
    start: clampInt(n.quiet?.start, 0, 1439, d.notify.quiet.start),
    end: clampInt(n.quiet?.end, 0, 1439, d.notify.quiet.end),
  };

  const pk = i.peak || {};
  let tzOk = false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: pk.timeZone }); tzOk = typeof pk.timeZone === 'string'; } catch { /* invalid zone */ }
  out.peak = {
    enabled: pk.enabled !== false,
    timeZone: tzOk ? pk.timeZone : d.peak.timeZone,
    days: Array.isArray(pk.days) ? [...new Set(pk.days.map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))].sort((a, b) => a - b) : d.peak.days,
    start: timeStr(pk.start, d.peak.start),
    end: timeStr(pk.end, d.peak.end),
  };

  const b = i.budgets || {};
  out.budgets.daily = posInt(b.daily);
  out.budgets.weekly = posInt(b.weekly);
  out.budgets.perProvider = {};
  for (const id of PROVIDER_IDS) {
    const v = posInt(b.perProvider?.[id]?.daily);
    if (v) out.budgets.perProvider[id] = { daily: v };
  }

  out.activeHours = {
    start: clampInt(i.activeHours?.start, 0, 1439, d.activeHours.start),
    end: clampInt(i.activeHours?.end, 1, 1440, d.activeHours.end),
  };
  if (out.activeHours.end <= out.activeHours.start) out.activeHours = { ...d.activeHours };
  out.retentionDays = clampInt(i.retentionDays, 7, 365, d.retentionDays);
  out.pollMinutes = clampInt(i.pollMinutes, 1, 60, d.pollMinutes);
  return out;
}

export function inQuietHours(s, now = new Date()) {
  if (!s.notify.quiet.on) return false;
  const m = now.getHours() * 60 + now.getMinutes();
  const { start, end } = s.notify.quiet;
  return start <= end ? m >= start && m < end : m >= start || m < end;
}
