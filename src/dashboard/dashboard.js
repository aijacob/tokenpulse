import { tr, trn, locale, loadLanguage, applyDocument, weekday } from '../lib/i18n.js';
import { h, s, mount } from '../lib/dom.js';
import { byId, PROVIDERS } from '../lib/providers.js';
import { PACE_TEXT } from '../lib/pace.js';
import { isPeak, peakWindows, PEAK_FACTS } from '../lib/peak.js';
import { HOUR } from '../lib/usage.js';
import { dollars, PRICES_CHECKED } from '../lib/prices.js';
import { ask, applyLook, themeButton, tokens, clock, duration, ago, icon, logo, meterRow, seg, chatUrl, pts, dayKey, tip, beatingLogo, peakLocal, zoneName } from '../ui/common.js';
import { limitGroups, tokenSummary, daily, heatmap, heaviestChats, peakInfo, peakUsage, totals, agentsView, agentDaily, AGENTS, hideName, comparisons } from '../ui/model.js';
import { achievements, BADGE_ICONS } from '../ui/achievements.js';

const $ = (q) => document.querySelector(q);
const DAY = 24 * HOUR;
let state = null;
let range = 14;
try { range = +(localStorage.getItem('tp:dash-range') || 14) || 14; } catch { /* default */ }
if (![7, 14, 30].includes(range)) range = 14;
// Draw charts at the width they will be shown, so their text stays at its real size.
const chartWidth = () => Math.round(Math.max(320, Math.min(1376, ($('#main')?.clientWidth || 1200) - 64)));
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); });
// Series the person switched off by clicking a legend.
let hidden = new Set();
try { hidden = new Set(JSON.parse(localStorage.getItem('tp:dash-hidden') || '[]')); } catch { /* none hidden */ }
const toggleSeries = (id) => {
  if (hidden.has(id)) hidden.delete(id); else hidden.add(id);
  try { localStorage.setItem('tp:dash-hidden', JSON.stringify([...hidden])); } catch { /* not available */ }
  render();
};
let firstPaint = true;
// Monday first; filled in the page's language once it has loaded.
const DAYS = [];
const dayLabel = (d, long = false) => new Date(`${d}T12:00:00`).toLocaleDateString(locale(), long ? { weekday: 'long', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' });
const dot = (color) => h('span', { class: 'dot', style: { '--pc': color } });
const nice = (max) => { const m = 10 ** Math.floor(Math.log10(Math.max(1, max))); const f = max / m; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * m; };

function header() {
  mount($('#range'), seg('Range', String(range), [['7', tr('7 days')], ['14', tr('14 days')], ['30', tr('30 days')]], (v) => {
    range = +v;
    try { localStorage.setItem('tp:dash-range', v); } catch { /* not available */ }
    render();
  }));
  mount($('#tools'),
    state?.settings ? themeButton(state.settings, (saved) => { state = { ...state, settings: saved }; render(); }) : null,
    h('button', { class: 'icon-btn', title: tr('Settings'), 'aria-label': tr('Settings'), onclick: () => chrome.runtime.openOptionsPage() }, icon('settings')),
    h('button', { class: 'icon-btn', title: tr('Check now'), 'aria-label': tr('Check usage now'), onclick: async () => { state = (await ask('ui:refresh')) || state; render(); } }, icon('refresh')));
}

const panel = (id, title, side, body, cls = '') => h('section', { class: `panel ${cls}`.trim(), 'aria-labelledby': id },
  h('div', { class: 'phead' }, h('h2', { id }, title), side ?? null), body);

// ---------- a stacked bar chart, shared by chats and agents ----------

function stackedBars({ days, series, value, label, height = 220 }) {
  const mode = state.settings.numbers;
  const W = chartWidth(), H = height, left = 48, bottom = 24, top = 10;
  const shown = series.filter((x) => !hidden.has(x.id));
  const totalOf = (d) => shown.reduce((a, x) => a + (value(d, x.id) || 0), 0);
  const top1 = nice(Math.max(1, ...days.map(totalOf)));
  const bw = (W - left) / days.length;
  const y = (v) => top + (1 - v / top1) * (H - top - bottom);
  const cols = days.map((d, i) => {
    let acc = 0;
    const col = s('g', { class: 'col', tabindex: 0, 'aria-label': tr('$1: $2 tokens', dayLabel(d.day, true), tokens(totalOf(d), mode)) });
    col.append(s('rect', { class: 'colhit', x: (left + i * bw).toFixed(1), y: top, width: bw.toFixed(1), height: H - top - bottom, rx: 4 }));
    for (const x of shown) {
      const v = value(d, x.id) || 0;
      if (!v) continue;
      const y1 = y(acc + v), y0 = y(acc);
      col.append(s('rect', { class: 'seg', x: (left + i * bw + bw * 0.2).toFixed(1), y: y1.toFixed(1), width: Math.max(2, bw * 0.6).toFixed(1), height: Math.max(1, y0 - y1).toFixed(1), rx: 2, style: { fill: x.color, '--d': `${i * 14}ms` } }));
      acc += v;
    }
    tip(col, () => {
      const rows = shown.map((x) => [x, value(d, x.id) || 0]).filter((r) => r[1]).sort((a, b) => b[1] - a[1]);
      return [h('strong', {}, tr('$1: $2 tokens', dayLabel(d.day, true), tokens(totalOf(d), mode))),
        ...rows.map(([x, v]) => h('div', { class: 'tiprow' }, dot(x.color), h('span', {}, x.name), h('span', { class: 'num' }, tokens(v, mode)))),
        rows.length ? null : h('div', { class: 'muted' }, tr('Nothing counted'))];
    });
    return col;
  });
  const grid = [0.25, 0.5, 0.75, 1].map((f) => [
    s('line', { class: f === 1 || f === 0.5 ? 'grid' : 'grid faint', x1: left, x2: W, y1: y(top1 * f), y2: y(top1 * f) }),
    f === 0.5 || f === 1 ? s('text', { x: left - 8, y: y(top1 * f) + 4, 'text-anchor': 'end' }, tokens(top1 * f, 'short')) : null]);
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor(W / 84))));
  const xl = days.map((d, i) => ((days.length - 1 - i) % every === 0
    ? s('text', { x: left + i * bw + bw / 2, y: H - 6, 'text-anchor': 'middle', class: i === days.length - 1 ? 'today' : null }, i === days.length - 1 ? tr('Today') : dayLabel(d.day))
    : null));
  return s('svg', { class: `bars${firstPaint ? ' grow' : ''}`, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label },
    grid, s('line', { class: 'axis', x1: left, x2: W, y1: y(0), y2: y(0) }), s('text', { x: left - 8, y: y(0) + 4, 'text-anchor': 'end' }, '0'), cols, xl);
}

function legend(series, totalsBy) {
  const mode = state.settings.numbers;
  return h('div', { class: 'legend', role: 'group', 'aria-label': tr('Show or hide') }, series.map((x) => h('button', {
    class: `lg${hidden.has(x.id) ? ' off' : ''}`, 'aria-pressed': String(!hidden.has(x.id)), onclick: () => toggleSeries(x.id),
    title: hidden.has(x.id) ? tr('Show $1', x.name) : tr('Hide $1', x.name),
  }, dot(x.color), x.name, totalsBy ? h('span', { class: 'lgv num' }, tokens(totalsBy[x.id] || 0, mode)) : null)));
}

// ---------- hero ----------

function summary(st) {
  const mode = st.settings.numbers;
  const c = comparisons(st);
  const today = tokenSummary(st, 'today');
  const from = dayKey(st.now - (range - 1) * DAY);
  const span = Object.values(totals(st.hours, from)).reduce((a, r) => a + r.in + r.out, 0)
    + Object.values(st.agents?.summary?.agents || {}).reduce((a, ag) => a + Object.entries(ag.hours || {}).filter(([k]) => k.slice(0, 10) >= from).reduce((x, [, r]) => x + r[0] + r[1], 0), 0);
  const p = peakInfo(st);
  const av = agentsView(st, range);
  const earned = achievements(st).filter((b) => b.earned).length;
  const change = (n, ref) => (n === null ? '' : tr('$1$2% vs $3', n >= 0 ? '+' : '', n, ref));
  const fig = (label, value, sub) => h('div', { class: 'hfig' }, h('span', { class: 'hlabel' }, label), h('span', { class: 'hvalue num' }, value), sub ? h('span', { class: 'hsub' }, sub) : null);
  return h('section', { class: 'hero wide', 'aria-label': tr('Today') },
    h('div', { class: 'herotext' },
      h('span', { class: 'hlabel' }, tr('Tokens today, chats and coding agents')),
      h('span', { class: 'hbig num' }, tokens(c.today, mode)),
      h('span', { class: 'hsub' }, change(c.todayChange, tr('this time yesterday')) || tr('Your first day of numbers'),
        today.budget ? h('span', { class: `hpace pace-${today.budget.status}` }, tr('. $1 on your daily budget', PACE_TEXT[today.budget.status].label)) : null),
      h('div', { class: 'hrow' },
        fig(tr('This week'), tokens(c.week, mode), change(c.weekChange, tr('last week so far'))),
        fig(tr('Last $1 days', range), tokens(span, mode), tr('about $1 a day', tokens(span / range, mode))),
        p ? fig(p.active ? tr('Claude peak hours until') : tr('Next Claude peak hours'), p.active ? clock(p.end, st.now) : p.next ? clock(p.next.start, st.now) : tr('None'),
          p.active ? tr('Sessions drain faster now') : p.next ? tr('In $1', duration(p.next.start - st.now)) : '') : null,
        st.settings.cost.show && av?.connected && av.cost !== null
          ? fig(tr('Coding agents at API prices'), dollars(av.cost, st.settings.cost.currency), tr('last $1 days', range))
          : fig(tr('Achievements'), `${earned}`, tr('earned this week')))));
}

// ---------- limits ----------

function statusLines(st) {
  const pages = st.status?.pages;
  if (!st.settings.status.on || !pages) return null;
  const tone = { none: 'ok', maintenance: 'warn', minor: 'warn', major: 'danger', critical: 'danger', unknown: 'none' };
  return h('div', { class: 'svc', role: 'status' }, Object.values(pages).map((p) => h('a', { class: `svcrow ${tone[p.indicator] || 'none'}`, href: p.page, target: '_blank', rel: 'noopener noreferrer' },
    h('span', { class: 'sdot' }), h('span', { class: 'sname' }, p.name), h('span', { class: 'muted' }, (p.description ? tr(p.description) : tr('Unknown'))))),
  h('span', { class: 'svcat muted' }, tr('Service status, $1', ago(st.status.at, st.now))));
}

function limitsPanel(st) {
  const groups = limitGroups(st);
  return panel('d-limits', tr('Limits and pace'), h('span', { class: 'muted' }, tr('The tick on each bar is an even pace')), [
    statusLines(st),
    groups.length ? groups.map((g) => h('div', { class: 'group' },
      h('div', { class: 'ghead' }, dot(`var(--p-${g.provider})`), h('span', { class: 'gname' }, g.name), g.plan ? h('span', { class: 'plan' }, g.plan) : null),
      g.message ? h('p', { class: 'gmsg' }, g.message) : null,
      g.rows.map((r) => meterRow(r)),
      g.extra ? meterRow({
        name: tr('Extra usage this month'), value: g.extra.used, percent: g.extra.share ?? 0,
        level: (g.extra.share ?? 0) >= 90 ? 'danger' : (g.extra.share ?? 0) >= 75 ? 'warn' : 'ok',
        resetText: g.extra.cap ? tr('of $1 cap$2', g.extra.cap, g.extra.balance ? tr(', $1 prepaid left', g.extra.balance) : '') : tr('No monthly cap'),
      }) : null,
      g.note ? h('p', { class: 'gsource muted' }, g.note) : null)) : h('p', { class: 'muted' }, tr('Claude, Grok, ChatGPT and Codex report limits. Turn one on in settings to see them here.'))]);
}

// ---------- tokens per day ----------

function dailyPanel(st) {
  const days = daily(st, range);
  const series = PROVIDERS.filter((p) => days.some((d) => d.by[p.id])).map((p) => ({ id: p.id, name: p.name, color: `var(--p-${p.id})` }));
  const sumBy = {};
  for (const d of days) for (const [id, r] of Object.entries(d.by)) sumBy[id] = (sumBy[id] || 0) + r.in + r.out;
  return panel('d-daily', tr('Tokens per day in AI chats'), series.length ? legend(series, sumBy) : null,
    series.length
      ? stackedBars({ days, series, value: (d, id) => (d.by[id] ? d.by[id].in + d.by[id].out : 0), label: tr('Chat tokens per day for the last $1 days', range) })
      : h('p', { class: 'muted empty' }, tr('Turn on an AI and send a message; each day fills in here.')), 'wide');
}

// ---------- heatmap ----------

function heatPanel(st) {
  const { grid, best } = heatmap(st, Math.max(range, 7));
  const max = Math.max(1, ...grid.flat());
  const cfg = st.settings.peak;
  const claudeOn = st.enabled.includes('claude') && cfg.enabled;
  const now = new Date(st.now);
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const cells = [h('span', {}), ...Array.from({ length: 24 }, (_, hr) => h('span', { class: 'hx' }, hr % 6 === 0 ? String(hr).padStart(2, '0') : ''))];
  grid.forEach((row, wd) => {
    cells.push(h('span', { class: 'hl' }, DAYS[wd]));
    row.forEach((v, hr) => {
      const t = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + wd, hr, 30).getTime();
      const pk = claudeOn && isPeak(t, cfg);
      const a = v ? 0.15 + 0.85 * Math.sqrt(v / max) : 0;
      const cell = h('span', {
        class: `cell${pk ? ' pk' : ''}`, tabindex: v ? 0 : null,
        style: v ? { background: `color-mix(in srgb, var(--b) ${Math.round(a * 100)}%, var(--track))` } : null,
      });
      tip(cell, () => [h('strong', {}, tr('$1 $2:00 to $3:00', DAYS[wd], String(hr).padStart(2, '0'), String((hr + 1) % 24).padStart(2, '0'))),
        h('div', {}, v ? tr('$1 tokens over these weeks', tokens(v, st.settings.numbers)) : tr('Nothing')), pk ? h('div', { class: 'tipnote' }, tr('Claude peak hours')) : null]);
      cells.push(cell);
    });
  });
  const scale = h('span', { class: 'heatscale', 'aria-hidden': 'true' }, tr('Less'), [0.15, 0.4, 0.65, 1].map((a) => h('i', { style: { background: `color-mix(in srgb, var(--b) ${Math.round(a * 100)}%, var(--track))` } })), tr('More'));
  return panel('d-heat', tr('Your busiest hours'), h('span', { class: 'muted' }, tr('Last $1 days, your time', Math.max(range, 7))), [
    h('div', { class: 'heat', role: 'img', 'aria-label': tr('Tokens by weekday and hour') }, cells),
    h('div', { class: 'heatcap' },
      h('span', {}, best ? tr('Busiest: $1 around $2:00', DAYS[best.wd], String(best.hr).padStart(2, '0')) : tr('Your pattern appears as you use your AIs')),
      h('span', { class: 'heatkeys' }, scale, claudeOn ? h('span', { class: 'heatkey muted' }, h('i', { class: 'pkkey' }), tr('Claude peak hours')) : null))]);
}

// ---------- chats and AIs ----------

function chatsPanel(st) {
  const rows = heaviestChats(st, range, 8);
  const mode = st.settings.numbers;
  return panel('d-chats', tr('Heaviest chats'), h('span', { class: 'muted' }, tr('Last $1 days', range)),
    rows.length ? h('div', { class: 'list' }, rows.map((r) => {
      const url = r.elsewhere || r.claudeCode ? null : chatUrl(r.provider, r.chatId, st.kimiOrigin);
      const name = r.elsewhere ? tr('Claude in other apps') : r.claudeCode ? 'Claude Code' : hideName(st, r.title, tr('$1 chat', byId(r.provider)?.name || '').trim());
      const sub = [r.elsewhere ? tr('Claude Duet, mobile and desktop apps') : r.claudeCode ? tr('Claude limits used while Claude Code was working') : byId(r.provider)?.name,
        r.context ? tr('$1 in the conversation$2', tokens(r.context, mode), r.contextShare ? tr(' ($1% of its context)', r.contextShare) : '') : null,
        (r.claudeSession || r.claudeWeekly) ? tr('$1% session, $2% week', pts(r.claudeSession), pts(r.claudeWeekly)) : null].filter(Boolean).join('. ');
      return h('div', { class: 'chat' },
        h('div', { class: 'ct' }, h('span', { class: 'ctitle' }, dot(`var(--p-${r.provider})`),
          url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, name) : h('span', { class: 't' }, name)),
        h('span', { class: 'cval num' }, r.total ? tr('$1 tokens', tokens(r.total, mode)) : tr('$1% session', pts(r.claudeSession)))),
        h('div', { class: 'csub' }, sub),
        url ? moveControl(st, r, name) : null);
    })) : h('p', { class: 'muted' }, tr('Nothing yet.')));
}

// Continue a chat on another AI: TokenPulse reads it from its page (which uses none of the
// account's usage, so it works after a limit is hit) and opens a new chat there with it typed in.
const MOVE_TO = PROVIDERS.map((p) => [p.id, p.name]);
// Kept outside the panel, which redraws whenever new usage arrives.
const moveStatus = new Map();
let cursorOk = false; // whether the person has seen what sending to Cursor means
function moveControl(st, r, name) {
  const key = `${r.provider}|${r.chatId}`;
  const status = h('span', { class: 'movestate muted', role: 'status' }, moveStatus.get(key) || '');
  const say = (t) => { moveStatus.set(key, t); for (const el of document.querySelectorAll('.movestate')) if (el.dataset.key === key) el.textContent = t; };
  status.dataset.key = key;
  const pick = h('select', { class: 'move', 'aria-label': tr('Continue "$1" in another AI', name), onchange: async (e) => {
    const to = e.target.value;
    if (!to) return;
    if (to === 'cursor' && !cursorOk) {
      cursorOk = true;
      e.target.value = '';
      say(tr('cursor.com receives this chat as part of a link, and the link stays in your browser history. Choose Cursor again to go ahead.'));
      return;
    }
    e.target.disabled = true;
    say(tr('Reading the chat…'));
    const res = await ask('ui:transfer', { provider: r.provider, chatId: r.chatId, to });
    e.target.disabled = false;
    e.target.value = '';
    const toName = byId(to)?.name || to;
    const left = res?.left ? trn(res.left, ' 1 older message was left out to fit.', ' $1 older messages were left out to fit.') : '';
    if (res?.ok && res.cursor) say(trn(res.n, 'Opening Cursor with 1 message as a prompt.$3 Check it in Cursor, then send.', 'Opening Cursor with $1 messages as a prompt.$3 Check it in Cursor, then send.', toName, left));
    else if (res?.ok) say(trn(res.n, 'Opened $2 with 1 message in its message box.$3 Check it, then send.', 'Opened $2 with $1 messages in its message box.$3 Check it, then send.', toName, left));
    else if (res?.off) {
      const url = URL.createObjectURL(new Blob([res.text], { type: 'text/markdown;charset=utf-8' }));
      const a = h('a', { href: url, download: tr('$1 hand-off.md', String(res.title || name).replace(/[^\p{L}\p{N} _.-]+/gu, '').trim().slice(0, 60) || 'chat') });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      say(tr('TokenPulse is not turned on for $1, so the hand-off was downloaded instead. Attach it to a new $2 chat.$3', toName, toName, left));
    } else say(res?.reason || tr('Could not move that chat.'));
  } },
  h('option', { value: '' }, tr('Continue in…')),
  MOVE_TO.filter(([id]) => id !== r.provider).map(([id, label]) => h('option', { value: id }, label)));
  return h('div', { class: 'moverow' }, pick, status);
}

function aiTable(st) {
  const from = dayKey(st.now - (range - 1) * DAY);
  const by = totals(st.hours, from);
  const mode = st.settings.numbers;
  const total = Object.values(by).reduce((a, r) => a + r.in + r.out, 0);
  const used = PROVIDERS.filter((p) => by[p.id] && by[p.id].in + by[p.id].out > 0).sort((a, b) => (by[b.id].in + by[b.id].out) - (by[a.id].in + by[a.id].out));
  const idle = PROVIDERS.filter((p) => st.enabled.includes(p.id) && p.chat !== false && !used.includes(p));
  const rows = used.map((p) => {
    const r = by[p.id];
    const read = st.reading?.[p.id];
    const status = read?.onChat && read.found === 0 ? tr('Cannot read the page layout')
      : p.limits === 'real' ? tr('Real limits') : p.limits === 'partial' ? tr('Limit warnings') : tr('Tokens only');
    const share = total ? ((r.in + r.out) / total) * 100 : 0;
    return h('tr', {},
      h('td', {}, h('span', { class: 'pname' }, dot(`var(--p-${p.id})`), p.name), h('div', { class: 'state' }, status)),
      h('td', { class: 'num' }, tokens(r.in, mode)),
      h('td', { class: 'num' }, tokens(r.out, mode)),
      h('td', { class: 'num' }, String(r.msgs)),
      h('td', { class: 'num' }, r.msgs ? tokens((r.in + r.out) / r.msgs, mode) : '–'),
      h('td', { class: 'num share' }, h('span', { class: 'sharebar', 'aria-hidden': 'true' }, h('i', { style: { width: `${share}%`, background: `var(--p-${p.id})` } })), `${Math.round(share)}%`));
  });
  return panel('d-ai', tr('By AI'), h('span', { class: 'muted' }, tr('Last $1 days', range)), [
    rows.length ? h('table', { class: 'ai' },
      h('thead', {}, h('tr', {}, ['AI', 'Sent', 'Received', 'Messages', tr('Per message'), 'Share'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, rows)) : h('p', { class: 'muted' }, tr('Nothing counted yet.')),
    idle.length ? h('p', { class: 'muted small' }, tr('Also on, nothing counted in this range: $1.', idle.map((p) => p.name).join(', '))) : null,
    h('p', { class: 'muted small' }, tr('Counted with OpenAI\'s o200k tokenizer from the text on the page: exact for ChatGPT, a close estimate for the others, whose tokenizers are not public. Files, images, web results and hidden reasoning are not on the page, so they are not counted.'))]);
}

// ---------- coding agents ----------

function agentsPanels(st) {
  const v = agentsView(st, range);
  if (!v) return null;
  const mode = st.settings.numbers;
  if (!v.connected) {
    return h('section', { class: 'panel wide promo-wide', 'aria-labelledby': 'd-agents', style: { '--img': `url(${chrome.runtime.getURL('images/desk.webp')})` } },
      h('div', { class: 'promotext' },
        h('h2', { id: 'd-agents' }, tr('Claude Code, Codex and Gemini CLI')),
        h('p', {}, tr('Connect the TokenPulse companion to see exact tokens from their logs, Codex\'s real limits, and what the work would cost at API prices.')),
        h('button', { class: 'btn light', onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#agents') }) }, tr('Connect coding agents'))));
  }
  const days = agentDaily(st, Math.min(range, st.settings.agents.days));
  const series = AGENTS.map((a) => ({ id: `agent:${a.id}`, name: a.name, color: `var(--p-${a.color})`, raw: a.id }));
  const sumBy = Object.fromEntries(v.rows.map((r) => [`agent:${r.id}`, r.total]));
  const showCost = st.settings.cost.show;
  const costLine = showCost && v.cost !== null
    ? h('p', { class: 'worth' }, tr('At API list prices this would cost about '), h('strong', { class: 'num' }, dollars(v.cost, st.settings.cost.currency)),
      tr(' over the last $1 days$2. Your plan does not charge this.', v.span, v.unpriced.length ? tr(', not counting $1 without a price', v.unpriced.length === 1 ? v.unpriced[0] : tr('$1 models', v.unpriced.length)) : ''))
    : showCost && v.unpriced.length ? h('p', { class: 'worth muted' }, tr('No API price known for $1. Add one in settings to see a cost.', v.unpriced.slice(0, 3).join(', '))) : null;
  const modelRows = v.models.filter((m) => m.in + m.out + m.cacheRead > 0).slice(0, 10).map((m) => h('tr', {},
    h('td', {}, h('span', { class: 'pname' }, dot(`var(--p-${m.color})`), m.name), h('div', { class: 'state' }, m.agent)),
    h('td', { class: 'num' }, tokens(m.in, mode)), h('td', { class: 'num' }, tokens(m.out, mode)),
    h('td', { class: 'num' }, tokens(m.cacheRead, mode)), h('td', { class: 'num' }, tokens(m.cacheWrite, mode)), h('td', { class: 'num' }, String(m.msgs)),
    showCost ? h('td', { class: 'num' }, dollars(m.cost, st.settings.cost.currency)) : null));
  const projects = st.settings.privacy ? [] : v.projects.slice(0, 8);
  const pmax = Math.max(1, ...projects.map((p) => p.total));
  return [
    panel('d-agents', tr('Coding agents per day'), legend(series, sumBy), [
      stackedBars({ days, series, value: (d, id) => d.by[id.slice(6)] || 0, label: tr('Coding agent tokens per day'), height: 200 }),
      costLine], 'wide'),
    panel('d-models', tr('By model'), h('span', { class: 'muted' }, tr('Last $1 days', v.modelsRanged ? v.span : v.days)), [
      modelRows.length ? h('table', { class: 'ai' },
        h('thead', {}, h('tr', {}, ['Model', 'Input', 'Output', tr('Cache read'), tr('Cache write'), 'Requests', showCost ? tr('API price') : null].filter(Boolean).map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, modelRows)) : h('p', { class: 'muted' }, tr('No requests in this range.')),
      h('p', { class: 'muted small' }, tr('Exact counts from each agent\'s own logs. Cache reads are tokens re-read from the prompt cache, billed at a small fraction of input.$1', showCost ? tr(' Prices checked $1.', PRICES_CHECKED) : ''))]),
    panel('d-projects', tr('By project'), h('span', { class: 'muted' }, tr('Last $1 days', v.days)),
      projects.length ? h('div', { class: 'list' }, projects.map((p) => h('div', { class: 'chat' },
        h('div', { class: 'ct' }, h('span', { class: 'ctitle' }, h('span', { class: 't' }, p.name)), h('span', { class: 'cval num' }, tr('$1 tokens', tokens(p.total, mode)))),
        h('div', { class: 'pbar', 'aria-hidden': 'true' }, h('i', { style: { width: `${(p.total / pmax) * 100}%` } })),
        h('div', { class: 'csub' }, tr('$1. $2 from cache', p.agents.join(', '), tokens(p.cacheRead, mode)))))) : h('p', { class: 'muted' }, st.settings.privacy ? tr('Project names are hidden.') : tr('No projects yet.'))),
  ];
}

// ---------- limits over time ----------

function historyChart({ title, from, to, lines, peak }) {
  const W = chartWidth(), H = 150, left = 40, right = 8, bottom = 22, top = 8;
  const span = to - from;
  const x = (t) => left + ((t - from) / span) * (W - left - right);
  const y = (v) => top + (1 - Math.min(100, Math.max(0, v)) / 100) * (H - top - bottom);
  const parts = [];
  if (peak) {
    for (let t = from; t < to; t += HOUR / 2) if (isPeak(t, peak)) parts.push(s('rect', { class: 'pkband', x: x(t).toFixed(1), y: top, width: ((W - left - right) / (span / (HOUR / 2))).toFixed(2), height: H - top - bottom }));
  }
  for (const v of [25, 50, 75, 100]) {
    parts.push(s('line', { class: v === 100 ? 'grid' : 'grid faint', x1: left, x2: W - right, y1: y(v), y2: y(v) }));
    if (v % 50 === 0) parts.push(s('text', { x: left - 6, y: y(v) + 4, 'text-anchor': 'end' }, `${v}%`));
  }
  // A line and a label at every midnight.
  const d0 = new Date(from); d0.setHours(24, 0, 0, 0);
  for (let t = d0.getTime(); t < to; t += DAY) {
    parts.push(s('line', { class: 'grid faint', x1: x(t), x2: x(t), y1: top, y2: H - bottom }));
    parts.push(s('text', { x: x(t + DAY / 2), y: H - 6, 'text-anchor': 'middle' }, new Date(t).toLocaleDateString(locale(), { weekday: 'short' })));
  }
  const drawn = [];
  for (const l of lines) {
    const p = l.points.filter((q) => q.t >= from && Number.isFinite(q.v));
    if (p.length < 2) continue;
    let d = `M${x(p[0].t).toFixed(1)} ${y(p[0].v).toFixed(1)}`;
    for (let i = 1; i < p.length; i++) {
      // A drop means a reset: draw it as a straight fall, not a slow slope.
      d += p[i].v < p[i - 1].v ? ` H${x(p[i].t).toFixed(1)} V${y(p[i].v).toFixed(1)}` : ` L${x(p[i].t).toFixed(1)} ${y(p[i].v).toFixed(1)}`;
    }
    if (l.area) parts.push(s('path', { class: 'harea', d: `${d} V${y(0).toFixed(1)} H${x(p[0].t).toFixed(1)} Z`, style: { fill: l.color } }));
    parts.push(s('path', { class: `hline${l.dash ? ' dash' : ''}`, d, style: { stroke: l.color } }));
    drawn.push({ ...l, p });
  }
  if (!drawn.length) return null;
  const cursor = s('line', { class: 'hcursor', x1: 0, x2: 0, y1: top, y2: H - bottom, visibility: 'hidden' });
  const hit = s('rect', { class: 'hhit', x: left, y: top, width: W - left - right, height: H - top - bottom, tabindex: 0, 'aria-label': tr('$1, hover to read values', title) });
  const svg = s('svg', { class: 'hist', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title }, parts, cursor, hit);
  let at = to;
  const valueAt = (pts2, t) => { let v = null; for (const q of pts2) { if (q.t > t) break; v = q.v; } return v; };
  hit.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    at = from + ((Math.min(W - right, Math.max(left, px)) - left) / (W - left - right)) * span;
    cursor.setAttribute('x1', x(at)); cursor.setAttribute('x2', x(at)); cursor.setAttribute('visibility', 'visible');
  });
  hit.addEventListener('pointerleave', () => cursor.setAttribute('visibility', 'hidden'));
  tip(hit, () => [h('strong', {}, new Date(at).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })),
    ...drawn.map((l) => { const v = valueAt(l.p, at); return h('div', { class: 'tiprow' }, dot(l.color), h('span', {}, l.name), h('span', { class: 'num' }, v === null ? '–' : `${Math.round(v)}%`)); }),
    peak && isPeak(at, peak) ? h('div', { class: 'tipnote' }, tr('Claude peak hours')) : null]);
  return h('div', { class: 'hblock' },
    h('div', { class: 'hhead' }, h('span', { class: 'hname' }, title),
      h('span', { class: 'legend inline' }, drawn.map((l) => h('span', {}, h('i', { class: `lkey${l.dash ? ' dash' : ''}${l.area ? ' area' : ''}`, style: { '--pc': l.color } }), l.name)))),
    svg);
}

function historyPanel(st) {
  const to = st.now, from = to - 7 * DAY;
  const charts = [];
  if (st.enabled.includes('claude')) {
    const hist = st.claude?.hist || [];
    const series = (key) => {
      const p = hist.filter((q) => Number.isFinite(q[key])).map((q) => ({ t: q.t, v: q[key] }));
      const live = st.claude?.usage?.limits?.find((l) => l.key === key);
      if (live) p.push({ t: to, v: live.percent });
      return p;
    };
    charts.push(historyChart({
      title: 'Claude', from, to, peak: st.settings.peak.enabled ? st.settings.peak : null,
      lines: [{ name: tr('5-hour session'), color: 'var(--p-claude)', area: true, points: series('session') }, { name: tr('Weekly'), color: 'var(--ink)', dash: true, points: series('weekly') }],
    }));
  }
  const ch = st.agents?.codexHist || [];
  if (ch.length) {
    const cur = st.agents?.codex?.main;
    const p1 = ch.filter((q) => Number.isFinite(q.p)).map((q) => ({ t: q.t, v: q.p }));
    const p2 = ch.filter((q) => Number.isFinite(q.s)).map((q) => ({ t: q.t, v: q.s }));
    if (cur?.primary) p1.push({ t: to, v: cur.primary.usedPercent });
    if (cur?.secondary) p2.push({ t: to, v: cur.secondary.usedPercent });
    charts.push(historyChart({ title: 'Codex', from, to, lines: [{ name: tr('5-hour limit'), color: 'var(--p-codex)', area: true, points: p1 }, { name: tr('Weekly'), color: 'var(--ink)', dash: true, points: p2 }] }));
  }
  const shown = charts.filter(Boolean);
  if (!shown.length) return null;
  return panel('d-hist', tr('Limits over the last week'), h('span', { class: 'muted' }, st.settings.peak.enabled && st.enabled.includes('claude') ? tr('Shaded: Claude peak hours. Hover for values') : tr('Hover for values')), shown, 'wide');
}

// ---------- peak hours ----------

function peakPanel(st) {
  const cfg = st.settings.peak;
  const mode = st.settings.numbers;
  const ais = PROVIDERS.filter((p) => st.enabled.includes(p.id)).map((p) => ({ id: p.id, name: p.name }));
  if (st.agents?.status?.state === 'connected') for (const a of AGENTS) if (st.agents.summary?.agents?.[a.id]) ais.push({ id: a.id, name: a.name });
  if (!ais.length) return null;
  const win = cfg.enabled ? peakWindows(cfg, st.now - DAY, 8).find((w) => w.end > st.now) : null;
  const sched = h('div', { class: 'list' }, ais.map((a) => {
    const facts = a.id === 'claude' ? PEAK_FACTS.claude : null;
    const L = facts && win ? peakLocal(cfg, st.now) : null;
    const local = L ? L.text : null;
    const exempt = a.id === 'claude-code';
    return h('div', { class: 'chat' },
      h('div', { class: 'ct' }, h('span', { class: 'ctitle' }, h('span', { class: 't' }, a.name)),
        h('span', { class: `cval${facts ? '' : ' muted'}` }, facts ? (cfg.enabled ? local : tr('Tracking off')) : exempt ? tr('Exempt on Pro and Max') : tr('None published'))),
      L ? h('div', { class: 'csub' }, tr('Shown in your time, $1. Announced as $2 to $3, $4.', L.zone, cfg.start, cfg.end, zoneName(cfg.timeZone)), L.shift ? ` ${L.shift}` : '') : null,
      facts ? h('div', { class: 'csub' }, tr(facts.effect)) : null,
      facts ? h('div', { class: 'csub' }, `${tr('Sources:')} `, facts.sources.map((s2, i) => [i ? ', ' : '', h('a', { href: s2.url, target: '_blank', rel: 'noopener noreferrer' }, s2.label)])) : null);
  }));

  const u = peakUsage(st, 7);
  const rows = [];
  const pctOf = (a, b) => (a + b ? Math.round((a / (a + b)) * 100) : null);
  if (u?.claude) {
    const c = u.claude;
    const avg = (b) => (b.n ? b.sum / b.n : null);
    const both = c.peak.n >= 3 && c.off.n >= 3;
    rows.push(h('div', { class: 'chat' },
      h('div', { class: 'ct' }, h('span', { class: 'ctitle' }, h('span', { class: 't' }, tr('Claude session use'))),
        h('span', { class: 'cval num' }, c.peak.sum + c.off.sum > 0 ? tr('$1% in peak hours', pctOf(c.peak.sum, c.off.sum)) : tr('No replies measured'))),
      h('div', { class: 'csub' }, c.peak.n + c.off.n
        ? trn(c.peak.n, '1 reply in peak hours used $2% of a session in total; $3 outside them used $4%.$5 Measured from claude.ai\'s own usage figures before and after each reply.', '$1 replies in peak hours used $2% of a session in total; $3 outside them used $4%.$5 Measured from claude.ai\'s own usage figures before and after each reply.', pts(c.peak.sum), c.off.n, pts(c.off.sum), both ? tr(' On average a reply used $1% of a session in peak hours and $2% outside them.', pts(avg(c.peak)), pts(avg(c.off))) : tr(' Averages per reply appear once there are at least 3 replies on each side.'))
        : tr('Measured from claude.ai\'s own usage figures before and after each reply. Nothing measured yet.'))));
  }
  if (u) {
    rows.push(h('div', { class: 'chat' },
      h('div', { class: 'ct' }, h('span', { class: 'ctitle' }, h('span', { class: 't' }, tr('Chat tokens'))),
        h('span', { class: 'cval num' }, u.chats.peak + u.chats.off ? tr('$1% in peak hours', pctOf(u.chats.peak, u.chats.off)) : tr('None yet'))),
      h('div', { class: 'csub' }, tr('$1 in peak hours, $2 outside them, across every AI you turned on.', tokens(u.chats.peak, mode), tokens(u.chats.off, mode)))));
    if (u.agents) rows.push(h('div', { class: 'chat' },
      h('div', { class: 'ct' }, h('span', { class: 'ctitle' }, h('span', { class: 't' }, tr('Coding agent tokens'))),
        h('span', { class: 'cval num' }, u.agents.peak + u.agents.off ? tr('$1% in peak hours', pctOf(u.agents.peak, u.agents.off)) : tr('None yet'))),
      h('div', { class: 'csub' }, tr('$1 in peak hours, $2 outside them. Claude Code on Pro and Max is exempt from the peak-hours reduction.', tokens(u.agents.peak, mode), tokens(u.agents.off, mode)))));
  }
  return panel('d-peak', tr('Peak hours'), h('span', { class: 'muted' }, tr('Your use: last 7 days')), [
    h('div', { class: 'peakgrid' },
      h('div', {}, h('h3', { class: 'sub' }, tr('Published schedules')), sched),
      h('div', {}, h('h3', { class: 'sub' }, tr('Your use in Claude\'s peak hours')), cfg.enabled ? h('div', { class: 'list' }, rows) : h('p', { class: 'muted' }, tr('Peak-hours tracking is off in settings.')))),
    h('p', { class: 'muted small' }, tr('Only Anthropic has published peak hours. OpenAI, Google, xAI and the others have not, so TokenPulse shows none for them rather than guessing. Every number here comes from readings on your device.'))], 'wide');
}

// ---------- achievements ----------

function badgesPanel(st) {
  const list = achievements(st);
  return panel('d-badges', tr('Achievements'), h('span', { class: 'muted' }, tr('$1 of $2 this week', list.filter((b) => b.earned).length, list.length)),
    h('ul', { class: 'dbadges' }, list.map((b) => {
      const R = 17, len = 2 * Math.PI * R;
      return h('li', { class: `dbadge${b.earned ? ' earned' : ''}` },
        s('svg', { viewBox: '0 0 40 40', width: 40, height: 40, 'aria-hidden': 'true' },
          s('circle', { cx: 20, cy: 20, r: R, class: 'btrack' }),
          s('circle', { cx: 20, cy: 20, r: R, class: 'bfill', transform: 'rotate(-90 20 20)', style: { strokeDasharray: `${len}`, strokeDashoffset: `${len * (1 - b.progress)}` } }),
          s('g', { transform: 'translate(11 11) scale(.75)', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
            ...(BADGE_ICONS[b.icon] || []).map((d) => s('path', { d })))),
        h('div', {}, h('div', { class: 'dbname' }, b.name, h('span', { class: 'dbstate' }, b.earned ? tr('Earned') : `${Math.round(b.progress * 100)}%`)), h('div', { class: 'dbdetail' }, b.detail)));
    })));
}

// ---------- page ----------

function render() {
  header();
  if (!state) return;
  applyLook(state.settings);
  const st = { ...state, now: Date.now() };
  const lead = limitGroups(st).flatMap((g) => g.rows).filter((r) => Number.isFinite(r.percent)).sort((a, b) => (b.percent - (b.elapsed ?? 50)) - (a.percent - (a.elapsed ?? 50)))[0];
  mount($('#logo'), beatingLogo(26, lead?.pace));
  mount($('#main'),
    summary(st),
    limitsPanel(st), h('div', { class: 'col-stack' }, heatPanel(st), aiTable(st)),
    dailyPanel(st),
    chatsPanel(st), badgesPanel(st),
    agentsPanels(st),
    peakPanel(st),
    historyPanel(st));
  firstPaint = false;
}

mount($('#logo'), logo(26));
async function load() { state = await ask('ui:state'); await loadLanguage(state?.settings?.language); DAYS.splice(0, 7, ...[1, 2, 3, 4, 5, 6, 0].map(weekday)); applyDocument(); render(); }
let loadTimer;
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id === chrome.runtime.id && msg?.type === 'tp:changed') { clearTimeout(loadTimer); loadTimer = setTimeout(load, 300); }
});
load();
setInterval(render, 60000);
