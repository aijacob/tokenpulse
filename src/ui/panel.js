import { tr, trn, N_, listOf, locale, loadLanguage, applyDocument } from '../lib/i18n.js';
import { dollars } from '../lib/prices.js';
import { h, s, mount } from '../lib/dom.js';
import { byId } from '../lib/providers.js';
import { PACE_TEXT } from '../lib/pace.js';
import {
  ask, applyLook, themeButton, tokens, pct, pts, clock, duration, ago, icon, logo, meterRow, seg, chatUrl, tip, hideTip, beatingLogo, rings,
  peakLocal,
} from './common.js';
import {
  limitGroups, tokenSummary, heaviestChats, peakInfo, agentsView, hideName, pulseHours, comparisons, PROVIDER_NAMES,
  peakUsage,
} from './model.js';
import { achievements, BADGE_ICONS } from './achievements.js';

const side = new URLSearchParams(location.search).has('side');
document.body.classList.toggle('side', side);
const $ = (q) => document.querySelector(q);

let view = { tab: 'overview', tokens: 'today', chats: 'today', agents: 'today' };
try { view = { ...view, ...JSON.parse(localStorage.getItem('tp:view') || '{}') }; } catch { /* default view */ }
const keepView = () => { try { localStorage.setItem('tp:view', JSON.stringify(view)); } catch { /* not available */ } };

let state = null;
let busy = false;
let animated = false;   // rings draw in once per opening, not on every refresh
let shownTab = null;    // the tab drawn last, so a background refresh does not replay entrances
let focusRing = null;   // which ring the pointer or keyboard is on

// ---------- header ----------

function tools() {
  const list = [];
  if (!side && chrome.sidePanel?.open) {
    list.push(h('button', {
      class: 'icon-btn', title: tr('Open in the side panel'), 'aria-label': tr('Open in the side panel'),
      onclick: async () => {
        const win = await chrome.windows.getCurrent();
        await chrome.sidePanel.open({ windowId: win.id });
        window.close();
      },
    }, icon('panel')));
  }
  list.push(
    h('button', { class: 'icon-btn', title: tr('Dashboard'), 'aria-label': tr('Open the dashboard'), onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL('src/dashboard/dashboard.html') }) }, icon('chart')),
    state?.settings ? themeButton(state.settings, (saved) => { state = { ...state, settings: saved }; render(); }) : null,
    h('button', { class: 'icon-btn', title: tr('Settings'), 'aria-label': tr('Settings'), onclick: () => chrome.runtime.openOptionsPage() }, icon('settings')),
    h('button', { class: `icon-btn${busy ? ' spin' : ''}`, id: 'refresh', title: tr('Check now'), 'aria-label': tr('Check usage now'), onclick: refresh }, icon('refresh')),
  );
  mount($('#tools'), list);
}

async function refresh() {
  busy = true; tools();
  const st = await ask('ui:refresh');
  busy = false;
  if (st) state = st;
  render();
}


// ---------- sections ----------

function peakStrip(st) {
  const p = peakInfo(st);
  if (!p?.active || !p.hasSession) return null;
  return h('div', { class: 'peakstrip', role: 'note' },
    h('strong', {}, tr('Claude peak hours until $1', clock(p.end, st.now))),
    h('span', { class: 'muted' }, tr('Sessions drain faster')));
}

function limitsSection(st) {
  const groups = limitGroups(st);
  if (!groups.length) return null;
  const body = groups.map((g) => {
    let side2 = null;
    if (g.provider === 'claude' && st.claude?.orgs?.length > 1) {
      side2 = h('select', {
        'aria-label': tr('Claude account'),
        onchange: async (e) => { state = await ask('ui:switch-org', { orgId: e.target.value }) || state; render(); },
      }, st.claude.orgs.map((o) => {
        const opt = h('option', { value: o.id }, o.name);
        if (o.id === st.claude.orgId) opt.selected = true;
        return opt;
      }));
    } else if (g.provider === 'claude') {
      const org = st.claude?.orgs?.find((o) => o.id === st.claude.orgId);
      if (org) side2 = h('span', { class: 'gside muted' }, [hideName(st, org.name, tr('Your account')), g.plan ? tr('$1 plan', g.plan) : null].filter(Boolean).join(', '));
    } else if (g.provider === 'codex' || g.provider === 'cursor') {
      side2 = h('span', { class: 'gside muted' }, g.plan ? tr('$1 plan', g.plan) : '');
    }
    const rows = g.rows.map((r) => {
      const el = meterRow({ ...r, note: r.primary ? r.note : null });
      if (r.primary) el.classList.add('primary');
      return el;
    });
    const extra = g.extra ? meterRow({
      name: tr('Extra usage this month'), value: g.extra.used, percent: g.extra.share ?? 0,
      level: (g.extra.share ?? 0) >= 90 ? 'danger' : (g.extra.share ?? 0) >= 75 ? 'warn' : 'ok',
      resetText: g.extra.cap ? tr('of $1 cap$2', g.extra.cap, g.extra.balance ? tr(', $1 prepaid left', g.extra.balance) : '') : tr('No monthly cap'),
    }) : null;
    if (extra) extra.classList.add('extra');
    let last = null;
    if (g.lastReply) {
      const t = g.lastReply;
      const parts = [t.session > 0 ? tr('$1% of the session', pts(t.session)) : null, t.weekly > 0 ? tr('$1% of the week', pts(t.weekly)) : null].filter(Boolean);
      last = h('p', { class: 'lastreply' }, tr('Last reply used '), h('strong', {}, parts.length ? listOf(parts) : tr('under 1%')), t.title && !st.settings.privacy ? tr(' in $1', t.title) : '', `, ${ago(t.t, st.now)}.`);
    }
    const stale = g.error && g.rows.length
      ? h('p', { class: 'stale' }, g.error === 'signed-out' ? tr('claude.ai says you are signed out. These figures are older.') : tr('Couldn\'t reach claude.ai $1.', ago(g.checkedAt, st.now)))
      : null;
    return h('div', { class: 'group' },
      h('div', { class: 'ghead' }, h('span', { class: 'dot', style: { '--pc': `var(--p-${g.provider})` } }), h('span', { class: 'gname' }, g.name), side2),
      stale,
      g.message ? h('p', { class: 'gmsg' }, g.message) : null,
      rows, extra, last,
      g.note ? h('p', { class: 'gsource muted' }, g.note) : null);
  });
  return h('section', { class: 'sec', 'aria-labelledby': 'h-limits' },
    h('div', { class: 'shead' }, h('h2', { id: 'h-limits' }, tr('Limits'))),
    body);
}

function tokensSection(st) {
  const range = view.tokens;
  const t = tokenSummary(st, range);
  const mode = st.settings.numbers;
  const budget = t.budget ? h('p', { class: 'budget' },
    h('span', { class: `pace pace-${t.budget.status}` }, PACE_TEXT[t.budget.status]?.label || ''),
    h('span', { class: 'muted' }, t.budget.period === 'week' ? tr(' with $1% of your weekly budget of $2 used', Math.round(t.budget.used), tokens(t.budget.cap, mode)) : tr(' with $1% of your daily budget of $2 used', Math.round(t.budget.used), tokens(t.budget.cap, mode)))) : null;
  const per = t.perBudget.map((b) => h('p', { class: 'budget' },
    h('span', { class: `pace pace-${b.status}` }, `${b.name}: ${PACE_TEXT[b.status]?.label || ''}`),
    h('span', { class: 'muted' }, tr(', $1 of $2', tokens(b.spent, mode), tokens(b.cap, mode)))));
  const stack = t.total > 0 ? h('div', { class: 'stack', role: 'img', 'aria-label': tr('Share of tokens by AI') },
    t.rows.filter((r) => r.total > 0).map((r) => h('div', { style: { width: `${(r.total / t.total) * 100}%`, '--pc': `var(--p-${r.id})` }, title: `${r.name}: ${tokens(r.total, mode)}` }))) : null;
  const active = t.rows.filter((r) => r.total > 0);
  const idle = t.rows.filter((r) => r.total === 0).map((r) => r.name);
  const rows = active.map((r) => h('div', { class: 'prow' },
    h('span', { class: 'pname' }, h('span', { class: 'dot', style: { '--pc': `var(--p-${r.id})` } }), r.name),
    h('span', { class: 'pval num' }, tokens(r.total, mode)),
    h('span', { class: 'psub' }, r.msgs ? trn(r.msgs, '$2 sent, $3 received, 1 message', '$2 sent, $3 received, $1 messages', tokens(r.in, mode), tokens(r.out, mode)) : tr('Nothing yet'))));
  return h('section', { class: 'sec', 'aria-labelledby': 'h-tokens' },
    h('div', { class: 'shead' }, h('h2', { id: 'h-tokens' }, tr('Tokens')), seg('Tokens range', range, [['today', tr('Today')], ['7d', tr('7 days')]], (v) => { view.tokens = v; keepView(); render(); })),
    h('div', { class: 'total' }, h('span', { class: 'big num' }, tokens(t.total, mode)), h('span', { class: 'muted' }, tr('tokens'))),
    budget, per, stack,
    h('div', { class: 'list' }, rows.length ? rows : h('p', { class: 'muted' }, t.rows.length ? tr('Nothing counted yet. Send a message on one of your AIs.') : tr('Turn on an AI in settings to start counting.')),
      rows.length && idle.length ? h('p', { class: 'idle muted' }, tr('Nothing yet from $1.', listOf(idle))) : null));
}

function pulseSection(st) {
  const series = pulseHours(st);
  const W = 348, H = 96, top = 8, bottom = 18;
  const max = Math.max(1, ...series.map((p) => p.v));
  const x = (i) => (i / (series.length - 1)) * W;
  const y = (v) => top + (1 - v / max) * (H - top - bottom);
  const bands = [];
  for (let i = 0; i < series.length; i++) {
    if (!series[i].peak) continue;
    let j = i;
    while (j + 1 < series.length && series[j + 1].peak) j++;
    bands.push(s('rect', { class: 'peakband', x: Math.max(0, x(i) - W / 46).toFixed(1), y: top, width: (x(j) - x(i) + W / 23).toFixed(1), height: H - top - bottom }));
    i = j;
  }
  // A smooth line through the hourly points.
  let d = `M0 ${y(series[0].v).toFixed(1)}`;
  for (let i = 1; i < series.length; i++) {
    const x0 = x(i - 1), x1 = x(i), mx = (x0 + x1) / 2;
    d += ` C${mx.toFixed(1)} ${y(series[i - 1].v).toFixed(1)}, ${mx.toFixed(1)} ${y(series[i].v).toFixed(1)}, ${x1.toFixed(1)} ${y(series[i].v).toFixed(1)}`;
  }
  const area = `${d} L${W} ${H - bottom} L0 ${H - bottom} Z`;
  const any = series.some((p) => p.v > 0);
  const mode = st.settings.numbers;
  const cursor = s('g', { class: 'cursor', style: { opacity: 0 } }, s('line', { class: 'cline', x1: 0, x2: 0, y1: top, y2: H - bottom }), s('circle', { class: 'cdot', r: 4, cx: 0, cy: 0 }));
  const hit = s('rect', { class: 'hit', x: 0, y: 0, width: W, height: H, tabindex: 0, 'aria-label': tr('Tokens per hour, move along to read each hour') });
  const svg = s('svg', { class: 'pulse', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': tr('Tokens over the last 24 hours') },
    s('defs', {},
      s('linearGradient', { id: 'pg', x1: '0', x2: '1', y1: '0', y2: '0' },
        s('stop', { offset: '0', style: { stopColor: 'var(--a)' } }), s('stop', { offset: '.55', style: { stopColor: 'var(--b)' } }), s('stop', { offset: '1', style: { stopColor: 'var(--c)' } })),
      s('linearGradient', { id: 'pa', x1: '0', x2: '0', y1: '0', y2: '1' },
        s('stop', { offset: '0', style: { stopColor: 'var(--b)', stopOpacity: 0.28 } }), s('stop', { offset: '1', style: { stopColor: 'var(--b)', stopOpacity: 0 } }))),
    bands,
    s('line', { class: 'base', x1: 0, x2: W, y1: H - bottom, y2: H - bottom }),
    any ? s('path', { d: area, fill: 'url(#pa)' }) : null,
    s('path', { class: 'pline', d, fill: 'none', stroke: 'url(#pg)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', pathLength: 100 }),
    cursor,
    s('text', { class: 'lbl', x: 0, y: H - 4 }, tr('$1 h ago', 24)),
    s('text', { class: 'lbl', x: W / 2, y: H - 4, 'text-anchor': 'middle' }, tr('$1 h ago', 12)),
    s('text', { class: 'lbl', x: W, y: H - 4, 'text-anchor': 'end' }, tr('Now')),
    hit);
  let idx = series.length - 1;
  const place = (i) => {
    idx = Math.max(0, Math.min(series.length - 1, i));
    const p = series[idx];
    cursor.style.opacity = '1';
    cursor.querySelector('line').setAttribute('x1', x(idx)); cursor.querySelector('line').setAttribute('x2', x(idx));
    cursor.querySelector('circle').setAttribute('cx', x(idx)); cursor.querySelector('circle').setAttribute('cy', y(p.v));
  };
  const indexAt = (clientX) => { const r = svg.getBoundingClientRect(); return Math.round(((clientX - r.left) / r.width) * (series.length - 1)); };
  hit.addEventListener('pointermove', (e) => place(indexAt(e.clientX)));
  hit.addEventListener('pointerleave', () => { cursor.style.opacity = '0'; });
  hit.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { place(idx - 1); e.preventDefault(); }
    if (e.key === 'ArrowRight') { place(idx + 1); e.preventDefault(); }
  });
  tip(hit, () => {
    const p = series[idx];
    const from = new Date(p.t); from.setMinutes(0);
    const parts = Object.entries(p.parts).sort((a, b) => b[1] - a[1]);
    return [
      h('strong', {}, tr('$1, $2 tokens', from.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }), tokens(p.v, mode))),
      ...parts.map(([id, v]) => h('div', { class: 'tiprow' }, h('span', { class: 'dot', style: { '--pc': `var(--p-${id === 'claude-code' ? 'claude' : id === 'codex' ? 'chatgpt' : id === 'gemini-cli' ? 'gemini' : id})` } }), h('span', {}, PROVIDER_NAMES[id] || id), h('span', { class: 'num' }, tokens(v, mode)))),
      p.peak ? h('div', { class: 'tipnote' }, tr('Claude peak hours')) : null,
    ];
  });
  const busiest = series.reduce((a, b) => (b.v > a.v ? b : a), series[0]);
  return h('section', { class: 'sec', 'aria-labelledby': 'h-pulse' },
    h('div', { class: 'shead' }, h('h2', { id: 'h-pulse' }, tr('Pulse')), h('span', { class: 'muted' }, tr('Hover to read each hour'))),
    svg,
    h('div', { class: 'pulsecap muted' },
      h('span', {}, any ? tr('Busiest around $1', new Date(busiest.t).toLocaleTimeString(locale(), { hour: 'numeric' })) : tr('No activity yet')),
      bands.length ? h('span', {}, tr('Shaded: Claude peak hours')) : null));
}

// ---------- overview ----------

const RING_COLORS = {
  'claude-session': '#F08A5D', 'claude-weekly': '#F6BE9F', 'codex-primary': '#4CD6A1', 'codex-secondary': '#A7EBCF',
  grok: '#B997EE', budget: '#7FB2FF', cursor: '#C9CDD4',
};

function ringList(st) {
  const groups = limitGroups(st);
  const out = [];
  for (const g of groups) {
    if (g.provider === 'claude') {
      for (const r of g.rows.filter((x) => x.key === 'session' || x.key === 'weekly')) {
        out.push({ id: `claude-${r.key}`, name: r.key === 'session' ? tr('Claude session') : tr('Claude week'), percent: r.percent, elapsed: r.elapsed, pace: r.pace, reset: r.resetText, color: RING_COLORS[`claude-${r.key}`] });
      }
    } else if (g.provider === 'codex') {
      const main = g.rows.filter((x) => x.key === 'codex-primary' || x.key === 'codex-secondary');
      for (const r of main) out.push({ id: r.key, name: tr('Codex $1', / limit$/i.test(r.name) ? r.name.replace(/ limit$/i, '').toLowerCase() : r.name), percent: r.percent, elapsed: r.elapsed, pace: r.pace, reset: r.resetText, color: RING_COLORS[r.key] });
    } else if (g.provider === 'grok' && g.rows[0]) {
      const r = g.rows[0];
      out.push({ id: 'grok', name: tr('Grok queries'), percent: r.percent, elapsed: r.elapsed, pace: r.pace, reset: r.resetText, color: RING_COLORS.grok });
    } else if (g.provider === 'cursor') {
      const r = g.rows.find((x) => x.key === 'cursor-total') || g.rows.find((x) => x.key === 'cursor-pool');
      if (r) out.push({ id: 'cursor', name: tr('Cursor'), percent: r.percent, elapsed: r.elapsed, pace: r.pace, reset: r.resetText, color: RING_COLORS.cursor });
    }
  }
  const t = tokenSummary(st, 'today');
  if (t.budget) out.push({ id: 'budget', name: tr('Daily budget'), percent: t.budget.used, elapsed: t.budget.elapsed, pace: t.budget.status, reset: tr('$1 of $2', tokens(t.budget.spent, st.settings.numbers), tokens(t.budget.cap, st.settings.numbers)), color: RING_COLORS.budget });
  // The most urgent first: furthest ahead of its clock.
  const urgency = (r) => r.percent - (Number.isFinite(r.elapsed) ? r.elapsed : 50);
  return out.sort((a, b) => urgency(b) - urgency(a)).slice(0, 4);
}

function ringsHero(st) {
  const list = ringList(st);
  const mode = st.settings.numbers;
  if (!list.length) {
    const c = comparisons(st);
    return h('section', { class: 'screen', 'aria-label': tr('Today') },
      h('div', { class: 'scrtext' },
        h('span', { class: 'scrlabel' }, tr('Tokens today')),
        h('span', { class: 'scrbig num' }, tokens(c.today, mode)),
        h('span', { class: 'scrsub' }, c.todayChange === null ? tr('Your first day of numbers') : tr('$1$2% vs this time yesterday', c.todayChange >= 0 ? '+' : '', c.todayChange))));
  }
  let current = list.find((r) => r.id === focusRing) || list[0];
  const center = h('div', { class: 'rcenter', 'aria-live': 'polite' });
  const drawCenter = () => center.replaceChildren(
    h('span', { class: 'rbig num' }, `${pct(current.percent)}`, h('small', {}, '%')),
    h('span', { class: 'rname' }, current.name),
    current.pace && PACE_TEXT[current.pace] ? h('span', { class: `rpace pace-${current.pace}` }, PACE_TEXT[current.pace].label) : h('span', { class: 'rpace' }, ''));
  let svg, legend;
  // Hovering a ring or a legend row brings that limit forward without rebuilding the panel.
  const focus = (id, sticky) => {
    if (sticky) { view.tab = 'limits'; keepView(); render(); return; }
    const next = list.find((r) => r.id === id);
    if (!next || next === current) return;
    current = next;
    focusRing = id;
    drawCenter();
    for (const g of svg.querySelectorAll('.ring')) g.classList.toggle('dim', g.dataset.id !== id);
    for (const b of legend.querySelectorAll('.rrow')) b.classList.toggle('on', b.dataset.id === id);
  };
  svg = rings(list, { size: 156, stroke: 11, gap: 4, onFocus: focus, animate: !animated });
  for (const g of svg.querySelectorAll('.ring')) g.classList.toggle('dim', g.dataset.id !== current.id);
  animated = true;
  drawCenter();
  legend = h('ul', { class: 'rlegend' }, list.map((r) => h('li', {},
    h('button', {
      class: `rrow${r.id === current.id ? ' on' : ''}`, dataset: { id: r.id },
      onpointerenter: () => focus(r.id),
      onfocus: () => focus(r.id),
      onclick: () => focus(r.id, true),
    },
      h('i', { style: { background: r.color } }),
      h('span', { class: 'rlname' }, r.name),
      h('span', { class: 'rlval num' }, `${Math.round(r.percent)}%`),
      h('span', { class: 'rlsub' }, r.reset || '')))));
  return h('section', { class: 'screen', 'aria-label': tr('Limits at a glance') },
    h('div', { class: 'rwrap' }, svg, center), legend,
    h('p', { class: 'scrhint' }, tr('The notch on each ring is an even pace. Click a ring for details.')));
}

function tiles(st) {
  const c = comparisons(st);
  const mode = st.settings.numbers;
  const p = peakInfo(st);
  const ag = agentsView(st, 'today');
  const tile = (label, value, sub, tab, cls = '') => h('button', { class: `tile ${cls}`, onclick: () => { view.tab = tab; keepView(); render(); } },
    h('span', { class: 'tlabel' }, label), h('span', { class: 'tvalue num' }, value), h('span', { class: 'tsub' }, sub));
  const change = (n, ref) => (n === null ? tr('First $1 of numbers', ref) : tr('$1$2% vs $3', n >= 0 ? '+' : '', n, ref));
  const list = [
    tile(tr('Tokens today'), tokens(c.today, mode), change(c.todayChange, tr('this time yesterday')), 'tokens'),
    tile(tr('This week'), tokens(c.week, mode), change(c.weekChange, tr('last week so far')), 'tokens'),
  ];
  if (ag?.connected) list.push(tile(tr('Coding agents today'), tokens(ag.total, mode), tr('$1 more from cache', tokens(ag.cache, mode)), 'agents'));
  if (p) list.push(tile(p.active ? tr('Peak hours until') : tr('Next peak hours'), p.active ? clock(p.end, st.now) : p.next ? clock(p.next.start, st.now) : tr('None'),
    p.active ? tr('Claude sessions drain faster') : p.next ? tr('In $1', duration(p.next.start - st.now)) : tr('None scheduled this week'), 'limits', p.active ? 'hot' : ''));
  return h('section', { class: 'tiles' }, list);
}

function badges(st) {
  const list = achievements(st);
  if (!list.length) return null;
  const earned = list.filter((b) => b.earned).length;
  return h('section', { class: 'sec', 'aria-labelledby': 'h-badges' },
    h('div', { class: 'shead' }, h('h2', { id: 'h-badges' }, tr('Achievements')), h('span', { class: 'muted' }, tr('$1 of $2 this week', earned, list.length))),
    h('ul', { class: 'badges' }, list.map((b) => {
      const R = 15, len = 2 * Math.PI * R;
      const art = s('svg', { viewBox: '0 0 36 36', width: 36, height: 36, 'aria-hidden': 'true' },
        s('circle', { cx: 18, cy: 18, r: R, class: 'btrack' }),
        s('circle', { cx: 18, cy: 18, r: R, class: 'bfill', transform: 'rotate(-90 18 18)', style: { strokeDasharray: `${len}`, strokeDashoffset: `${len * (1 - b.progress)}` } }),
        s('g', { transform: 'translate(10 10) scale(.6667)', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
          ...(BADGE_ICONS[b.icon] || []).map((d) => s('path', { d }))));
      const li = h('li', { class: `badge${b.earned ? ' earned' : ''}`, tabindex: 0 }, art, h('span', { class: 'bname' }, b.name));
      tip(li, () => [h('strong', {}, b.earned ? tr('$1, earned', b.name) : b.name), h('div', {}, b.detail)]);
      return li;
    })));
}

function agentsMini(st) {
  const v = agentsView(st, 'today');
  if (!v) return null;
  if (!v.connected) {
    return h('section', { class: 'promo', style: { '--img': `url(${chrome.runtime.getURL('images/desk.webp')})` } },
      h('div', { class: 'promotext' },
        h('strong', {}, tr('Claude Code and Codex too')),
        h('span', {}, tr('Exact tokens and Codex\'s real limits from your computer.')),
        h('button', { class: 'btn light', onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#agents') }) }, tr('Connect'))));
  }
  return null; // shown as a tile when connected
}

function agentsSection(st) {
  const range = view.agents || 'today';
  const v = agentsView(st, range);
  if (!v) return null;
  const head = h('div', { class: 'shead' }, h('h2', { id: 'h-agents' }, tr('Coding agents')),
    v.connected ? seg('Agents range', range, [['today', tr('Today')], ['7d', tr('7 days')]], (x) => { view.agents = x; keepView(); render(); }) : null);
  if (!v.connected) {
    return h('section', { class: 'sec', 'aria-labelledby': 'h-agents' }, head,
      h('div', { class: 'promo tall', style: { '--img': `url(${chrome.runtime.getURL('images/desk.webp')})` } },
        h('div', { class: 'promotext' },
          h('strong', {}, v.state === 'not-installed' ? tr('The companion is not installed yet') : tr('See Claude Code, Codex and Gemini CLI')),
          h('span', {}, tr('Exact tokens from their logs, and Codex\'s real 5-hour and weekly limits.')),
          h('button', { class: 'btn light', onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#agents') }) }, tr('Connect coding agents')))));
  }
  const mode = st.settings.numbers;
  const maxRow = Math.max(1, ...v.rows.map((r) => r.total + r.cacheRead));
  const rows = v.rows.map((r) => h('div', { class: 'prow' },
    h('span', { class: 'pname' }, h('span', { class: 'dot', style: { '--pc': `var(--p-${r.color})` } }), r.name),
    h('span', { class: 'pval num' }, tokens(r.total, mode)),
    tip(h('div', { class: 'abar', tabindex: 0, 'aria-label': tr('$1: fresh tokens and cache reads', r.name) },
      h('span', { class: 'afresh', style: { width: `${(r.total / maxRow) * 100}%`, '--pc': `var(--p-${r.color})` } }),
      h('span', { class: 'acache', style: { width: `${(r.cacheRead / maxRow) * 100}%`, '--pc': `var(--p-${r.color})` } })),
    () => [h('strong', {}, r.name), h('div', {}, tr('$1 in, $2 out', tokens(r.in, mode), tokens(r.out, mode))), h('div', {}, tr('$1 read from cache, $2 written', tokens(r.cacheRead, mode), tokens(r.cacheWrite, mode)))]),
    h('span', { class: 'psub' }, r.msgs
      ? trn(r.msgs, '$2 in, $3 out, $4 from cache, 1 request', '$2 in, $3 out, $4 from cache, $1 requests', tokens(r.in, mode), tokens(r.out, mode), tokens(r.cacheRead, mode))
      : tr('Nothing $1$2', range === '7d' ? 'this week' : 'today', r.last ? `. Last used ${ago(r.last, st.now)}` : ''))));
  const proj = st.settings.privacy ? [] : v.projects.slice(0, 3);
  return h('section', { class: 'sec', 'aria-labelledby': 'h-agents' }, head,
    h('div', { class: 'total' }, h('span', { class: 'big num' }, tokens(v.total, mode)), h('span', { class: 'muted' }, tr('tokens in and out'))),
    v.cache ? h('p', { class: 'budget muted' }, tr('Plus $1 read from cache, which costs far less', tokens(v.cache, mode))) : null,
    st.settings.cost.show && v.cost !== null ? h('p', { class: 'worth' },
      h('span', {}, tr('Worth about ')), h('strong', { class: 'num' }, dollars(v.cost, st.settings.cost.currency)), h('span', { class: 'muted' }, tr(' at API prices'))) : null,
    h('div', { class: 'list' }, rows.length ? rows : h('p', { class: 'muted' }, tr('No Claude Code, Codex or Gemini CLI logs found on this computer.'))),
    proj.length ? h('p', { class: 'idle muted' }, tr('Busiest projects, last $1 days: $2', v.days, proj.map((p) => `${p.name} (${tokens(p.total, mode)})`).join(', '))) : null);
}

function chatsSection(st, limit = 6) {
  const range = view.chats;
  const rows = heaviestChats(st, range === '7d' ? '7d' : 'today', limit);
  const mode = st.settings.numbers;
  const items = rows.map((r) => {
    const url = r.elsewhere || r.claudeCode ? null : chatUrl(r.provider, r.chatId, st.kimiOrigin);
    const name = r.elsewhere ? tr('Claude in other apps') : r.claudeCode ? 'Claude Code' : hideName(st, r.title, tr('$1 chat', byId(r.provider)?.name || '').trim());
    const title = url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, name) : h('span', { class: 't' }, name);
    const value = r.total ? tr('$1 tokens', tokens(r.total, mode)) : r.claudeSession ? tr('$1% session', pts(r.claudeSession)) : tr('under 1%');
    const subs = [];
    if (r.elsewhere) subs.push(tr('Claude Duet, mobile and desktop apps'));
    else if (r.claudeCode) subs.push(tr('Claude limits used while Claude Code was working'));
    else subs.push(byId(r.provider)?.name || r.provider);
    if (r.context) subs.push(tr('$1 in the conversation$2', tokens(r.context, mode), r.contextShare ? tr(', about $1% of its context', r.contextShare) : ''));
    if (r.claudeSession || r.claudeWeekly) subs.push(tr('$1% session, $2% week', pts(r.claudeSession), pts(r.claudeWeekly)));
    return h('div', { class: 'chat' },
      h('div', { class: 'ct' }, h('span', { class: 'ctitle' }, h('span', { class: 'dot', style: { '--pc': `var(--p-${r.provider})` } }), title), h('span', { class: 'cval num' }, value)),
      h('div', { class: 'csub' }, subs.join('. ')));
  });
  return h('section', { class: 'sec', 'aria-labelledby': 'h-chats' },
    h('div', { class: 'shead' }, h('h2', { id: 'h-chats' }, tr('Heaviest chats')), seg('Chats range', range, [['today', tr('Today')], ['7d', tr('7 days')]], (v) => { view.chats = v; keepView(); render(); })),
    items.length ? items : h('p', { class: 'muted' }, tr('Chats show up here once you send a message.')));
}

function peakSection(st) {
  const p = peakInfo(st);
  if (!p) return null;
  const cfg = st.settings.peak;
  const line = p.active
    ? tr('On now, until $1 ($2 left).', clock(p.end, st.now), duration(p.end - st.now))
    : p.next ? tr('Next from $1 to $2, in $3.', clock(p.next.start, st.now), clock(p.next.end, st.now), duration(p.next.start - st.now)) : tr('None scheduled this week.');
  return h('section', { class: 'sec', 'aria-labelledby': 'h-peak' },
    h('div', { class: 'shead' }, h('h2', { id: 'h-peak' }, tr('Claude peak hours'))),
    h('p', { class: 'peakline' }, line),
    (() => {
      const L = peakLocal(cfg, st.now);
      return [
        h('p', { class: 'peaknote muted' }, L ? tr('In your time, $1: $2. A 5-hour session runs out faster then on Free, Pro and Max chat; weekly limits are not affected.', L.zone, L.text) : null),
        L?.shift ? h('p', { class: 'peaknote muted' }, L.shift) : null];
    })(),
    peakLine(st));
}

// Your own share of use in peak hours this week, from measured readings only.
function peakLine(st) {
  const u = peakUsage(st, 7);
  if (!u) return null;
  const parts = [];
  const share = (b) => (b.peak + b.off ? Math.round((b.peak / (b.peak + b.off)) * 100) : null);
  const c = u.claude;
  if (c && c.peak.sum + c.off.sum > 0) parts.push(tr('$1% of your measured Claude session use', Math.round((c.peak.sum / (c.peak.sum + c.off.sum)) * 100)));
  if (share(u.chats) !== null) parts.push(tr('$1% of your chat tokens', share(u.chats)));
  if (!parts.length) return null;
  return h('p', { class: 'peaknote' }, tr('Last 7 days in peak hours: $1.', listOf(parts)));
}

// ---------- page ----------

function emptyState() {
  return h('div', { class: 'empty' },
    h('h1', {}, tr('Choose the AIs to measure')),
    h('p', {}, tr('Every AI is turned off in settings. Turn on the ones you use, and connect Claude Code, Codex and Gemini CLI if you like.')),
    h('button', { class: 'btn primary', onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#sites') }) }, tr('Choose AIs')));
}

const OVERVIEW = {
  limits: ringsHero, tokens: tiles, pulse: pulseSection, agents: agentsMini, achievements: badges,
  chats: (st) => chatsSection(st, 3), peak: peakSection,
};

const TABS = [
  ['overview', N_('Overview'), 'overview'],
  ['limits', N_('Limits'), 'limits'],
  ['tokens', N_('Tokens'), 'tokens'],
  ['agents', N_('Agents'), 'agents'],
];

function tabBar() {
  const bar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': tr('TokenPulse views') }, TABS.map(([id, label, ic]) => h('button', {
    role: 'tab', id: `tab-${id}`, 'aria-selected': String(view.tab === id), tabindex: view.tab === id ? 0 : -1,
    onclick: () => { view.tab = id; keepView(); hideTip(); render(); },
    onkeydown: (e) => {
      const i = TABS.findIndex((t) => t[0] === view.tab);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        view.tab = TABS[(i + ((e.key === 'ArrowRight') !== (document.documentElement.dir === 'rtl') ? 1 : TABS.length - 1)) % TABS.length][0];
        keepView(); render(); document.getElementById(`tab-${view.tab}`)?.focus();
      }
    },
  }, icon(ic), h('span', {}, tr(label)))));
  const i = TABS.findIndex((t) => t[0] === view.tab);
  bar.style.setProperty('--i', String(Math.max(0, i)));
  return bar;
}

function render() {
  tools();
  if (!state) return;
  applyLook(state.settings);
  const st = { ...state, now: Date.now() };
  $('#checked').textContent = st.claude?.usage?.checkedAt ? tr('Checked $1', ago(st.claude.usage.checkedAt, st.now)) : '';
  const lead = ringList(st)[0];
  mount($('#logo'), beatingLogo(22, lead?.pace));
  if (!st.enabled.length && !(st.agents?.status?.state === 'connected')) { mount($('#tabs'), null); return mount($('#main'), emptyState()); }
  mount($('#tabs'), tabBar());
  let parts;
  if (view.tab === 'limits') parts = [peakStrip(st), limitsSection(st), peakSection(st)];
  else if (view.tab === 'tokens') parts = [tokensSection(st), pulseSection(st), chatsSection(st)];
  else if (view.tab === 'agents') parts = [agentsSection(st)];
  else {
    parts = [peakStrip(st)];
    for (const sec of st.settings.sections) if (sec.on && OVERVIEW[sec.id]) parts.push(OVERVIEW[sec.id](st));
  }
  const entering = shownTab !== view.tab;
  shownTab = view.tab;
  const panel = h('div', { role: 'tabpanel', 'aria-labelledby': `tab-${view.tab}`, class: `tabpanel tab-${view.tab}${entering ? ' enter' : ''}` }, parts);
  mount($('#main'), panel);
}

async function load() {
  state = await ask('ui:state');
  await loadLanguage(state?.settings?.language);
  applyDocument();
  render();
}

mount($('#logo'), beatingLogo(22, 'unknown'));
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id === chrome.runtime.id && msg?.type === 'tp:changed') load();
});
load().then(() => ask('ui:refresh').then((st) => { if (st) { state = st; render(); } }));
setInterval(render, 30000);
