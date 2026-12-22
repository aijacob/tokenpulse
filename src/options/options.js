import { tr, trn, locale, loadLanguage, applyDocument, LANGUAGES, weekday } from '../lib/i18n.js';
import { h, mount } from '../lib/dom.js';
import { PROVIDERS } from '../lib/providers.js';
import { SECTIONS, ACCENTS, BADGE_SOURCES, normalize } from '../lib/settings.js';
import { peakNow, DEFAULT_PEAK } from '../lib/peak.js';
import { ask, applyLook, logo, icon, clock, peakLocal } from '../ui/common.js';
import { PRICES_CHECKED, priceFor } from '../lib/prices.js';

const $ = (q) => document.querySelector(q);
let st = null;
let S = null; // working copy of the settings

let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 1800);
}

let saveTimer;
function save(now = false) {
  clearTimeout(saveTimer);
  const go = async () => {
    const saved = await ask('ui:set-settings', { settings: S });
    // Keep editing the same working copy: the controls on the page hold references into it.
    if (saved) { applyLook(normalize(saved)); toast(tr('Saved')); } else toast(tr('Could not save'));
  };
  if (now) go(); else saveTimer = setTimeout(go, 350);
}

const minToTime = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const timeToMin = (t, end = false) => {
  const [hh, mm] = String(t).split(':').map(Number);
  const v = hh * 60 + (mm || 0);
  return end && v === 0 ? 1440 : v;
};

function field(label, control, help) {
  const id = `f${Math.random().toString(36).slice(2, 8)}`;
  if (control instanceof HTMLElement && ['INPUT', 'SELECT'].includes(control.tagName)) control.id = id;
  return [
    h('div', { class: 'field' },
      control instanceof HTMLElement && ['INPUT', 'SELECT'].includes(control.tagName) ? h('label', { for: id }, label) : h('span', { class: 'flabel' }, label),
      control),
    help ? h('div', { class: 'field' }, h('span', {}), h('p', { class: 'help' }, help)) : null,
  ];
}

function check(label, checked, onchange) {
  return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: checked || null, onchange: (e) => onchange(e.target.checked) }), h('span', {}, label));
}

function select(options, value, onchange) {
  const el = h('select', { onchange: (e) => onchange(e.target.value) }, options.map(([v, label]) => {
    const o = h('option', { value: v }, label);
    if (String(v) === String(value)) o.selected = true;
    return o;
  }));
  return el;
}

// ---------- sections ----------

function sitesSection() {
  const rows = PROVIDERS.map((p) => {
    const on = st.enabled.includes(p.id);
    const r = st.reading?.[p.id];
    let stateLine = null;
    if (on && r?.onChat && r.found === 0 && Date.now() - r.at < 7 * 864e5) {
      stateLine = h('p', { class: 'sstate warn' }, tr('On, but the last $1 chat page showed no messages TokenPulse could read. The site may have changed its layout.', p.name));
    } else if (on) {
      stateLine = h('p', { class: 'sstate on' }, r?.found ? tr('On. Reading $1 messages on the last chat page.', r.found) : tr('On. Open a chat to start counting.'));
    }
    const sw = h('button', {
      class: 'switch', role: 'switch', 'aria-checked': String(on), 'aria-label': `${p.name}: ${on ? 'on' : 'off'}`,
      onclick: async () => {
        if (on) {
          await ask('ui:disable', { provider: p.id });
          await reload();
          return toast(tr('$1 turned off', p.name));
        }
        let granted = false;
        try { granted = await chrome.permissions.request({ origins: p.matches }); } catch { granted = false; }
        if (!granted) return toast(tr('$1 was not turned on', p.name));
        await ask('ui:enable', { provider: p.id });
        await reload();
        toast(tr('$1 turned on', p.name));
      },
    }, h('span', { class: 'knob' }));
    const btn = sw;
    return h('div', { class: 'site' },
      h('span', { class: 'dot', style: { '--pc': `var(--p-${p.id})` } }),
      h('span', { class: 'sname' }, p.name, h('span', { class: 'tag' }, p.maker), p.reading === 'beta' ? h('span', { class: 'tag' }, tr('Reading in beta')) : null),
      btn,
      h('p', { class: 'snote' }, tr(p.note)),
      stateLine);
  });
  return h('section', { id: 'sites' },
    h('h2', {}, tr('AIs')),
    h('p', { class: 'lead' }, tr('Every AI is on from the start. Turn off any you don\'t use and TokenPulse stops reading that site straight away; you can turn it back on here at any time.')),
    rows,
    h('p', { class: 'small muted' }, tr('Claude Duet, the Claude mobile and desktop apps, Claude in Chrome and Claude Code share your Claude plan\'s limits. Their usage shows up in Claude\'s real numbers, listed as Claude in other apps. Their individual messages can\'t be counted from a browser.')));
}

function agentsSection() {
  const A = S.agents;
  const ag = st.agents || {};
  const status = ag.status?.state;
  const id = chrome.runtime.id;
  // Ids the companion already trusts: GitHub install, Edge Add-ons, Opera add-ons, and Firefox.
  const KNOWN_IDS = ['dihlnjgcppnbkmbhdhcbnneidlmdihae', 'mbbiehiphkomdoponnegoibdjfjkbfpm', 'lkagoedebhhngphdhlhcfbmfajbkpfap', 'flgaohkjlbcfapledljnfmccbjegfbka', 'tokenpulse@oldport.ae'];
  const cmd = `node companion/install.mjs${KNOWN_IDS.includes(id) ? '' : ` --extension-id ${id}`}`;
  const STATUS = {
    connected: ['on', tr('Connected to companion $1', ag.status?.version || '').trim()],
    'not-installed': ['warn', tr('Chrome could not find the companion. Run the install command below, then click Check again. If it still fails, restart Chrome.')],
    forbidden: ['warn', tr('The companion was installed for a different TokenPulse id. Run the command again exactly as shown, with --extension-id $1.', id)],
    crashed: ['warn', tr('The companion started but stopped. Make sure Node.js 18 or newer is installed, then run the install command again.')],
    unreachable: ['warn', tr('The companion did not answer. Run the install command again.')],
    'not-allowed': ['', tr('Step 1 is not done yet.')],
  };
  const [cls, line] = STATUS[status] || ['', ag.allowed ? tr('Not checked yet.') : tr('Step 1 is not done yet.')];
  const found = ag.status?.agents ? h('ul', { class: 'facts' }, [['claude-code', 'Claude Code'], ['codex', 'Codex'], ['gemini-cli', tr('Gemini CLI')]].map(([k, name]) =>
    h('li', {}, `${name}: ${ag.status.agents[k]?.found ? tr('found on this computer') : 'not found'}`))) : null;
  const copyBtn = h('button', { class: 'btn', onclick: async () => {
    try { await navigator.clipboard.writeText(cmd); toast(tr('Command copied')); } catch { toast(tr('Select the command and copy it')); }
  } }, tr('Copy'));
  return h('section', { id: 'agents' },
    h('h2', {}, tr('Coding agents')),
    h('p', { class: 'lead' }, tr('Claude Code, Codex and Gemini CLI run on your computer, not in a browser tab, so TokenPulse reads them through a small companion program. It reads only their usage logs, keeps only the numbers, never connects to the internet, and only TokenPulse can start it.')),
    h('h3', {}, tr('1. Allow TokenPulse to talk to its companion')),
    ag.allowed ? h('p', { class: 'sstate on' }, tr('Allowed.')) : h('button', { class: 'btn primary', onclick: async () => {
      let ok = false;
      try { ok = await chrome.permissions.request({ permissions: ['nativeMessaging'] }); } catch { ok = false; }
      toast(ok ? tr('Allowed') : tr('Not allowed'));
      await reload();
    } }, tr('Allow')),
    h('h3', {}, tr('2. Install the companion once')),
    h('p', {}, tr('You need Node.js 18 or newer. '),
      h('a', { href: 'https://github.com/aijacob/tokenpulse/releases/latest/download/tokenpulse-companion.zip', target: '_blank', rel: 'noopener' }, tr('Download the companion')),
      tr(' and unzip it (if you installed TokenPulse from GitHub, it is already in that folder). Open a terminal (PowerShell on Windows) in the unzipped folder and run:')),
    h('div', { class: 'inline' }, h('code', { class: 'cmd' }, cmd), copyBtn),
    h('p', { class: 'small muted' }, tr('It copies the companion into your user folder and registers it for Chrome, Edge, Brave and Chromium. No administrator rights are needed. To remove it later, run the same command with --uninstall.')),
    h('h3', {}, tr('3. Check the connection')),
    h('div', { class: 'inline' },
      h('button', { class: 'btn', disabled: ag.allowed ? null : true, onclick: async () => { const r = await ask('ui:agents-check'); if (r) st = r; render(); } }, tr('Check the connection')),
      h('span', { class: `sstate ${cls}` }, line)),
    found,
    h('h3', {}, tr('Options')),
    check(tr('Read Codex\'s plan limits from the Codex app'), A.codexLimits, (v) => { A.codexLimits = v; save(); }),
    h('p', { class: 'small muted' }, tr('The companion starts Codex\'s own local app server in read-only mode and asks it for your 5-hour and weekly limits. Codex uses its own sign-in; TokenPulse never sees it. Off: TokenPulse uses the limits Codex last wrote to its session log instead.')),
    check(tr('Show project folder names'), A.projectNames, (v) => { A.projectNames = v; save(); }),
    field(tr('Read logs from the last'), select([[7, tr('7 days')], [14, tr('14 days')], [30, tr('30 days')], [60, tr('60 days')], [90, tr('90 days')]], A.days, (v) => { A.days = +v; save(); })),
    h('p', { class: 'small muted' }, tr('Claude Code uses your Claude plan\'s limits. Turn on Claude above to see them; usage while Claude Code is working is labelled Claude Code there.')));
}

function lookSection() {
  const accents = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': tr('Accent') }, Object.entries(ACCENTS).map(([k, a]) =>
    h('label', { class: 'chip' },
      h('input', { type: 'radio', name: 'accent', value: k, checked: S.accent === k || null, onchange: () => { S.accent = k; applyLook(S); save(); } }),
      h('span', { class: 'swatch', style: { '--sa': a.a, '--sb': a.b, '--sc': a.c } }), tr(a.name))));
  return h('section', { id: 'look' },
    h('h2', {}, tr('Look')),
    field(tr('Language'), select([['auto', tr('Automatic (browser language)')], ...LANGUAGES], S.language, async (v) => {
      S.language = v; save(true);
      await loadLanguage(v); applyDocument(); render();
    }), tr('For TokenPulse on every page. The AI sites keep their own language.')),
    field(tr('Theme'), select([['system', tr('Match the system')], ['light', tr('Light')], ['dark', tr('Dark, charcoal')]], S.theme, (v) => { S.theme = v; applyLook(S); save(); })),
    field(tr('Accent'), accents, tr('Colours the pulse line, the logo and focus rings. Status colours stay the same.')),
    field(tr('Density'), select([['comfortable', tr('Comfortable')], ['compact', tr('Compact')]], S.density, (v) => { S.density = v; applyLook(S); save(); })),
    field(tr('Numbers'), select([['short', tr('Short, like 18.4k')], ['full', tr('Full, like 18,412')]], S.numbers, (v) => { S.numbers = v; save(); })),
    check(tr('Hide chat titles and project names, for screen sharing'), S.privacy, (v) => { S.privacy = v; save(); }));
}

function panelSection() {
  const list = h('ol', { class: 'order' });
  const draw = () => mount(list, S.sections.map((sec, i) => {
    const meta = SECTIONS.find((x) => x.id === sec.id);
    return h('li', {},
      h('input', { type: 'checkbox', checked: sec.on || null, 'aria-label': tr('Show $1', tr(meta.name)), onchange: (e) => { sec.on = e.target.checked; save(); } }),
      h('div', {}, h('div', { class: 'oname' }, tr(meta.name)), h('div', { class: 'ohint' }, tr(meta.hint))),
      h('div', { class: 'moves' },
        h('button', { class: 'icon-btn', 'aria-label': tr('Move $1 up', tr(meta.name)), disabled: i === 0 || null, onclick: () => { [S.sections[i - 1], S.sections[i]] = [S.sections[i], S.sections[i - 1]]; draw(); save(); } }, icon('up')),
        h('button', { class: 'icon-btn', 'aria-label': tr('Move $1 down', tr(meta.name)), disabled: i === S.sections.length - 1 || null, onclick: () => { [S.sections[i + 1], S.sections[i]] = [S.sections[i], S.sections[i + 1]]; draw(); save(); } }, icon('down'))));
  }));
  draw();
  return h('section', { id: 'panel' },
    h('h2', {}, tr('Panel')),
    h('p', { class: 'lead' }, tr('Choose what the toolbar popup and the side panel show, and in what order.')),
    list);
}

function pillSection() {
  const P = S.pill;
  const items = [
    ['limits', tr('Limits, with the pace mark')], ['resets', tr('Time until each limit resets (the weekly one on hover)')], ['pace', tr('Ahead of pace, on track or behind pace')], ['chat', tr('Tokens in this chat')],
    ['today', tr('Tokens in your AI chats today (hidden while zero)')], ['peak', tr('Claude peak hours')], ['lastReply', tr('Cost of the last Claude reply')],
    ['draft', tr('Tokens in the message you are typing')], ['replies', tr('Claude replies left in the session, at your recent pace')],
  ];
  const opacityOut = h('span', { class: 'muted num' }, `${P.opacity}%`);
  return h('section', { id: 'pill' },
    h('h2', {}, tr('On the page')),
    h('p', { class: 'lead' }, tr('Your limits on each AI site: as a bar inside the message box, or as a pill you can drag anywhere and click for details.')),
    check(tr('Show limits on AI sites (the bar or the pill)'), P.show, (v) => { P.show = v; save(); }),
    field(tr('Where'), select([['composer', tr('In the message box')], ['floating', tr('Floating pill')]], P.placement, (v) => { P.placement = v; save(); }),
      tr('If a site\'s message box can\'t be found, the floating pill shows instead.')),
    check(tr('Add a usage section to the left panel (Claude and ChatGPT)'), P.sidebar, (v) => { P.sidebar = v; save(); }),
    check(tr('Show this chat\'s token count at the top of the page'), P.topMeter, (v) => { P.topMeter = v; save(); }),
    check(tr('On claude.ai, count everything Claude reads each turn'), P.fullContext, (v) => { P.fullContext = v; save(); }),
    h('p', { class: 'small muted' }, tr('Adds files, pasted text, images, tool results, earlier thinking and project knowledge to the count, read from claude.ai\'s own copy of the open chat with your sign-in. The text is counted in memory and dropped; only the totals are shown. Claude\'s own system prompt and tool definitions are not visible, so they are never counted.')),
    field(tr('Colours'), select([['site', tr('Match each AI site')], ['app', tr('Use TokenPulse\'s light or dark theme')]], P.look, (v) => { P.look = v; save(); }),
      tr('Matching the site uses its own background, text colour and font, and follows it when you switch the site between light and dark.')),
    field(tr('Size'), select([['regular', tr('Regular')], ['small', tr('Small')]], P.size, (v) => { P.size = v; save(); })),
    field(tr('Opacity'), h('div', { class: 'inline' }, h('input', { type: 'range', min: 40, max: 100, step: 5, value: P.opacity, 'aria-label': tr('Pill opacity'), oninput: (e) => { P.opacity = +e.target.value; opacityOut.textContent = `${P.opacity}%`; save(); } }), opacityOut)),
    h('h3', {}, tr('Show')),
    items.map(([k, label]) => check(label, P.items[k], (v) => { P.items[k] = v; save(); })),
    h('h3', {}, tr('Hide on')),
    h('div', { class: 'chips' }, PROVIDERS.map((p) => h('label', { class: 'chip' },
      h('input', { type: 'checkbox', checked: P.hideOn.includes(p.id) || null, onchange: (e) => { P.hideOn = e.target.checked ? [...P.hideOn, p.id] : P.hideOn.filter((x) => x !== p.id); save(); } }), p.name))),
    h('div', { class: 'buttons' }, h('button', { class: 'btn', onclick: () => { P.pos = null; save(true); } }, tr('Move the pill back to its corner'))));
}

function badgeSection() {
  return h('section', { id: 'badge' },
    h('h2', {}, tr('Toolbar badge')),
    field(tr('Badge shows'), select(BADGE_SOURCES.map((b) => [b.id, tr(b.name)]), S.badge, (v) => { S.badge = v; save(); }),
      tr('The badge turns amber when a limit runs ahead of pace or passes 75%, and red past 90%.')));
}

function budgetsSection() {
  const num = (value, onset, label) => h('input', { type: 'number', min: 0, step: 1000, value: value ?? '', placeholder: tr('No budget'), 'aria-label': label, oninput: (e) => { onset(e.target.value === '' ? null : +e.target.value); save(); } });
  return h('section', { id: 'budgets' },
    h('h2', {}, tr('Budgets and pace')),
    h('p', { class: 'lead' }, tr('Pace compares how much you have used with how much of the time has passed. For limits that is the limit\'s own window. For token budgets it is your active hours.')),
    field(tr('Daily budget, all AIs'), num(S.budgets.daily, (v) => { S.budgets.daily = v; }, tr('Daily token budget')), tr('Tokens per day across every AI. Leave empty for none.')),
    field(tr('Weekly budget, all AIs'), num(S.budgets.weekly, (v) => { S.budgets.weekly = v; }, tr('Weekly token budget')), tr('Weeks start on Monday.')),
    h('h3', {}, tr('Daily budget per AI')),
    PROVIDERS.filter((p) => st.enabled.includes(p.id)).map((p) => field(p.name,
      num(S.budgets.perProvider[p.id]?.daily, (v) => { if (v) S.budgets.perProvider[p.id] = { daily: v }; else delete S.budgets.perProvider[p.id]; }, tr('$1 daily budget', p.name)))),
    st.enabled.length ? null : h('p', { class: 'muted small' }, tr('Turn on an AI to give it its own budget.')),
    h('h3', {}, tr('Active hours')),
    field(tr('Your day runs from'), h('div', { class: 'inline' },
      h('input', { type: 'time', value: minToTime(S.activeHours.start), 'aria-label': tr('Start of day'), onchange: (e) => { S.activeHours.start = timeToMin(e.target.value); save(); } }),
      h('span', { class: 'muted' }, tr('to')),
      h('input', { type: 'time', value: minToTime(S.activeHours.end % 1440), 'aria-label': tr('End of day'), onchange: (e) => { S.activeHours.end = timeToMin(e.target.value, true); save(); } })),
    tr('Budget pace only counts these hours, so a quiet morning before work does not read as behind.')));
}

function alertsSection() {
  const N = S.notify;
  const th = [50, 75, 90, 95, 100];
  return h('section', { id: 'alerts' },
    h('h2', {}, tr('Alerts')),
    field(tr('Tell me when a limit or budget passes'), h('div', { class: 'chips' }, th.map((t) => h('label', { class: 'chip' },
      h('input', { type: 'checkbox', checked: N.thresholds.includes(t) || null, onchange: (e) => { N.thresholds = e.target.checked ? [...N.thresholds, t] : N.thresholds.filter((x) => x !== t); save(); } }), `${t}%`)))),
    check(tr('When a limit I had nearly used up resets'), N.reset, (v) => { N.reset = v; save(); }),
    check(tr('When a limit runs ahead of pace and would run out before it resets'), N.pace, (v) => { N.pace = v; save(); }),
    check(tr('When I go ahead of pace on a token budget'), N.budget, (v) => { N.budget = v; save(); }),
    field(tr('Before Claude peak hours start'), select([[0, tr('Don\'t alert')], [5, '5 minutes before'], [15, '15 minutes before'], [30, '30 minutes before'], [60, tr('An hour before')]], N.peakBefore, (v) => { N.peakBefore = +v; save(); })),
    check(tr('When Claude peak hours end'), N.peakEnd, (v) => { N.peakEnd = v; save(); }),
    check(tr('When a weekly limit is about to reset with much of it unused'), N.leftover.on, (v) => { N.leftover.on = v; save(); }),
    field(tr('Remind me'), h('div', { class: 'inline' },
      select([[6, '6 hours'], [12, '12 hours'], [24, tr('A day')], [48, tr('Two days')]], N.leftover.hours, (v) => { N.leftover.hours = +v; save(); }),
      h('span', { class: 'muted' }, tr('before the reset, if under')),
      select([[25, '25%'], [50, '50%'], [75, '75%']], N.leftover.below, (v) => { N.leftover.below = +v; save(); }),
      h('span', { class: 'muted' }, tr('is used'))),
    tr('Works for Claude\'s and Codex\'s weekly limits. Unused allowance does not carry over.')),
    check(tr('When Claude or OpenAI report an outage (needs service status, below)'), N.status, (v) => { N.status = v; save(); }),
    check(tr('When a chat gets long'), N.longChat.on, (v) => { N.longChat.on = v; save(); }),
    field(tr('Long means'), select([[50000, tr('50,000 tokens')], [100000, tr('100,000 tokens')], [150000, tr('150,000 tokens')], [200000, tr('200,000 tokens')], [300000, tr('300,000 tokens')]], N.longChat.at, (v) => { N.longChat.at = +v; save(); }),
      tr('Every reply makes the AI read the whole conversation again, so long chats use limits faster. The token bar at the top of the chat turns amber at this size and red at twice it, and you get one notification at each.')),
    h('h3', {}, tr('Daily recap')),
    check(tr('Send me a summary of the day'), S.recap.on, (v) => { S.recap.on = v; save(); }),
    field(tr('At'), h('input', { type: 'time', value: minToTime(S.recap.at), 'aria-label': tr('Recap time'), onchange: (e) => { S.recap.at = timeToMin(e.target.value); save(); } })),
    h('h3', {}, tr('Quiet hours')),
    check(tr('Hold alerts during quiet hours'), N.quiet.on, (v) => { N.quiet.on = v; save(); }),
    field(tr('Quiet from'), h('div', { class: 'inline' },
      h('input', { type: 'time', value: minToTime(N.quiet.start), 'aria-label': tr('Quiet hours start'), onchange: (e) => { N.quiet.start = timeToMin(e.target.value); save(); } }),
      h('span', { class: 'muted' }, tr('to')),
      h('input', { type: 'time', value: minToTime(N.quiet.end), 'aria-label': tr('Quiet hours end'), onchange: (e) => { N.quiet.end = timeToMin(e.target.value); save(); } }))));
}

function peakSection() {
  const P = S.peak;
  const zones = (Intl.supportedValuesOf?.('timeZone') || ['America/Los_Angeles', 'UTC']);
  const days = [1, 2, 3, 4, 5, 6, 0].map((d) => [d, weekday(d)]);
  const now = peakNow(P);
  const local = now.active ? tr('Peak hours are on now, until $1 your time.', clock(now.end))
    : now.next ? tr('Next peak in your time: $1 to $2.', clock(now.next.start), clock(now.next.end, now.next.start)) : tr('No peak hours scheduled.');
  return h('section', { id: 'peak' },
    h('h2', {}, tr('Claude peak hours')),
    h('p', { class: 'lead' }, tr('Since 26 March 2026, Claude\'s 5-hour session limit runs out faster on weekdays from 05:00 to 11:00 Pacific time on Free, Pro and Max chat plans. Weekly limits are not affected. Claude Code on Pro and Max has been exempt since 6 May 2026, and verified Ultra accounts have no 5-hour limit. Anthropic announced the window on X rather than in its help centre, so change it here if it moves. No other AI in TokenPulse publishes peak hours.')),
    (() => {
      const L = peakLocal(P);
      return h('div', { class: 'peaklocal' },
        h('p', { class: 'small' }, tr('Your time zone: $1, from this computer.', L ? L.zone : '')),
        L ? h('p', { class: 'small' }, h('strong', {}, tr('In your time: $1', L.text))) : null,
        h('p', { class: 'small' }, local),
        L?.shift ? h('p', { class: 'small muted' }, L.shift) : null);
    })(),
    check(tr('Track Claude peak hours'), P.enabled, (v) => { P.enabled = v; save(); }),
    field(tr('Days'), h('div', { class: 'chips' }, days.map(([d, name]) => h('label', { class: 'chip' },
      h('input', { type: 'checkbox', checked: P.days.includes(d) || null, onchange: (e) => { P.days = e.target.checked ? [...P.days, d] : P.days.filter((x) => x !== d); save(); render(); } }), name)))),
    field(tr('From'), h('div', { class: 'inline' },
      h('input', { type: 'time', value: P.start, 'aria-label': tr('Peak start'), onchange: (e) => { P.start = e.target.value; save(); render(); } }),
      h('span', { class: 'muted' }, tr('to')),
      h('input', { type: 'time', value: P.end, 'aria-label': tr('Peak end'), onchange: (e) => { P.end = e.target.value; save(); render(); } }))),
    field(tr('Announced in the time zone'), select(zones.map((z) => [z, z.replace(/_/g, ' ')]), P.timeZone, (v) => { P.timeZone = v; save(); render(); })),
    h('p', { class: 'small muted' }, tr('The days and times above are as Anthropic announced them, in this time zone. TokenPulse turns them into your own time everywhere it shows them, including when clocks change.')),
    h('div', { class: 'buttons' }, h('button', { class: 'btn', onclick: () => { S.peak = structuredClone(DEFAULT_PEAK); save(true); render(); } }, tr('Restore the announced schedule'))));
}

function statusSection() {
  const on = S.status.on && st.statusAllowed;
  const sw = h('button', {
    class: 'switch', role: 'switch', 'aria-checked': String(on), 'aria-label': tr('Service status: $1', on ? 'on' : 'off'),
    onclick: async () => {
      if (on) { S.status.on = false; save(true); await chrome.permissions.remove({ origins: ['https://status.claude.com/*', 'https://status.openai.com/*'] }).catch(() => {}); return reload(); }
      let ok = false;
      try { ok = await chrome.permissions.request({ origins: ['https://status.claude.com/*', 'https://status.openai.com/*'] }); } catch { ok = false; }
      if (!ok) return toast(tr('Service status was not turned on'));
      S.status.on = true;
      await ask('ui:set-settings', { settings: S });
      await reload();
      toast(tr('Service status turned on'));
    },
  }, h('span', { class: 'knob' }));
  return h('section', { id: 'status' },
    h('h2', {}, tr('Service status')),
    h('div', { class: 'site' },
      h('span', { class: 'dot', style: { '--pc': 'var(--ok)' } }),
      h('span', { class: 'sname' }, tr('Check status.claude.com and status.openai.com')),
      sw,
      h('p', { class: 'snote' }, tr('When a reply stalls, it helps to know whether the service itself is having trouble. TokenPulse reads only the public summary from these two pages every few minutes, without cookies or sign-in. Off by default.'))));
}

function costSection() {
  const C = S.cost;
  const list = h('div', { class: 'prices' });
  const n = (v, on, label) => h('input', { type: 'number', min: 0, step: 0.01, value: v, 'aria-label': label, oninput: (e) => { on(+e.target.value || 0); save(); } });
  const draw = () => mount(list,
    C.prices.length ? h('div', { class: 'prow head' }, [tr('Model name contains'), 'Input', 'Output', tr('Cache read'), tr('Cache write'), ''].map((t) => h('span', {}, t))) : null,
    C.prices.map((r, i) => h('div', { class: 'prow' },
      h('input', { type: 'text', value: r.match, maxlength: 60, placeholder: 'gpt-5.6', 'aria-label': tr('Model name contains'), oninput: (e) => { r.match = e.target.value.trim(); save(); } }),
      n(r.in, (v) => { r.in = v; }, tr('Input price')), n(r.out, (v) => { r.out = v; }, tr('Output price')),
      n(r.cacheRead, (v) => { r.cacheRead = v; }, tr('Cache read price')), n(r.cacheWrite, (v) => { r.cacheWrite = v; }, tr('Cache write price')),
      h('button', { class: 'icon-btn', 'aria-label': tr('Remove the price for $1', r.match || 'this model'), onclick: () => { C.prices.splice(i, 1); draw(); save(); } }, icon('close')))));
  draw();
  const models = Object.values(st.agents?.summary?.agents || {}).flatMap((a) => Object.keys(a.models || {})).filter((m) => m !== 'unknown');
  const missing = [...new Set(models)].filter((m) => !priceFor(m, C.prices));
  return h('section', { id: 'cost' },
    h('h2', {}, tr('API prices')),
    h('p', { class: 'lead' }, tr('TokenPulse can show what your coding agent usage would cost at each maker\'s API list price, as a way to see what your plan is worth and which models cost most. Your subscription does not charge this. Built-in prices were checked on $1.', PRICES_CHECKED)),
    check(tr('Show API-equivalent costs (coding agents and the next Claude chat turn)'), C.show, (v) => { C.show = v; save(); }),
    field(tr('Currency'), h('div', { class: 'inline' },
      h('input', { type: 'text', value: C.currency.code, maxlength: 3, size: 4, placeholder: 'USD', 'aria-label': tr('Currency code'), oninput: (e) => { C.currency.code = e.target.value.trim().toUpperCase(); save(); } }),
      h('span', { class: 'muted' }, tr('1 USD =')),
      h('input', { type: 'number', min: 0, step: 0.0001, value: C.currency.rate, 'aria-label': tr('Rate for one US dollar'), oninput: (e) => { C.currency.rate = +e.target.value || 1; save(); } })),
      tr('A three-letter code such as AED, EUR or GBP, and the rate you want to use. TokenPulse never looks rates up, so update it yourself when it moves.')),
    missing.length ? h('p', { class: 'sstate warn' }, tr('No price yet for $1$2. Add one below.', missing.slice(0, 4).join(', '), missing.length > 4 ? tr(' and $1 more', missing.length - 4) : '')) : null,
    h('h3', {}, tr('Your own prices')),
    h('p', { class: 'small muted' }, tr('In US dollars per million tokens. They win over the built-in table, so you can fix a price that changed or add a model.')),
    list,
    h('div', { class: 'buttons' }, h('button', { class: 'btn', onclick: () => { C.prices.push({ match: missing[C.prices.length] || '', in: 0, out: 0, cacheRead: 0, cacheWrite: 0 }); draw(); save(); } }, tr('Add a price'))));
}

function dataSection() {
  const download = (name, text, type) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const stamp = () => new Date().toISOString().slice(0, 10);
  // Text that a spreadsheet would run as a formula gets a leading apostrophe.
  const cell = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const del = h('button', { class: 'btn danger' }, tr('Delete all history'));
  del.addEventListener('click', async () => {
    if (del.dataset.armed !== '1') {
      del.dataset.armed = '1';
      del.textContent = tr('Click again to delete');
      setTimeout(() => { del.dataset.armed = ''; del.textContent = tr('Delete all history'); }, 4000);
      return;
    }
    await ask('ui:clear');
    del.dataset.armed = '';
    del.textContent = tr('Delete all history');
    toast(tr('History deleted'));
  });
  return h('section', { id: 'data' },
    h('h2', {}, tr('Data and security')),
    field(tr('Keep history for'), select([[14, '2 weeks'], [30, '30 days'], [60, '60 days'], [90, '90 days'], [180, '6 months'], [365, tr('A year')]], S.retentionDays, (v) => { S.retentionDays = +v; save(); })),
    field(tr('Check usage every'), select([[1, 'Minute'], [2, '2 minutes'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, 'Hour']], S.pollMinutes, (v) => { S.pollMinutes = +v; save(); }),
      tr('Claude and Grok are also checked after every reply while their tab is open.')),
    h('div', { class: 'buttons' },
      h('button', { class: 'btn', onclick: async () => {
        const all = await ask('ui:export');
        const rows = [['date', 'hour', 'ai', 'tokens_sent', 'tokens_received', 'messages']];
        for (const [k, v] of Object.entries(all?.['tok:hours'] || {}).sort()) {
          const [hk, p] = k.split('|');
          rows.push([hk.slice(0, 10), hk.slice(11, 13), p, v.in, v.out, v.msgs]);
        }
        // Coding agents, from the companion's last summary.
        for (const [id, a] of Object.entries(all?.['agents:summary']?.agents || {})) {
          for (const [hk, r] of Object.entries(a.hours || {}).sort()) rows.push([hk.slice(0, 10), hk.slice(11, 13), id, r[0], r[1], r[4]]);
        }
        download(`tokenpulse-tokens-${stamp()}.csv`, rows.map((r) => r.map(cell).join(',')).join('\n'), 'text/csv');
        toast(tr('Exported $1 rows', rows.length - 1));
      } }, tr('Export tokens as CSV')),
      h('button', { class: 'btn', onclick: async () => {
        const all = await ask('ui:export');
        download(`tokenpulse-${stamp()}.json`, JSON.stringify(all, null, 2), 'application/json');
        toast(tr('Exported'));
      } }, tr('Export everything as JSON')),
      del),
    h('h3', {}, tr('Back up your settings')),
    h('p', { class: 'small muted' }, tr('Save your settings to a file, then load them in another browser or after reinstalling. The file holds settings only, no history.')),
    h('div', { class: 'buttons' },
      h('button', { class: 'btn', onclick: () => { download(`tokenpulse-settings-${stamp()}.json`, JSON.stringify({ tokenpulseSettings: 1, settings: S }, null, 2), 'application/json'); toast(tr('Settings saved to a file')); } }, tr('Save settings to a file')),
      h('label', { class: 'btn file' }, tr('Load settings from a file'),
        h('input', { type: 'file', accept: 'application/json,.json', class: 'sr', onchange: async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f || f.size > 200000) return toast(tr('That file is not a TokenPulse settings file'));
          let data = null;
          try { data = JSON.parse(await f.text()); } catch { data = null; }
          if (data?.tokenpulseSettings !== 1 || typeof data.settings !== 'object') return toast(tr('That file is not a TokenPulse settings file'));
          const saved = await ask('ui:set-settings', { settings: normalize(data.settings) });
          if (!saved) return toast(tr('Could not load the settings'));
          await reload();
          toast(tr('Settings loaded'));
        } }))),
    h('h3', {}, tr('How TokenPulse protects your data')),
    h('ul', { class: 'facts' },
      h('li', {}, tr('Access only to the AI sites it supports, and you can turn any of them off. It never asks for all websites, your tabs, cookies or browsing history.')),
      h('li', {}, tr('It talks only to the AI sites you turned on, and to two public status pages if you turn service status on. No servers, analytics, trackers or third-party code.')),
      h('li', {}, tr('Message text, your draft and, on claude.ai, the chat\'s files and tool results are counted in memory and dropped. Only token counts are stored, with a keyed hash so the same message is not counted twice.')),
      h('li', {}, tr('Your history lives in storage that web pages and other extensions cannot reach, and it never leaves this browser.')),
      h('li', {}, tr('It never reads sign-in tokens or passwords, and does not run in Incognito windows.')),
      h('li', {}, tr('The companion for coding agents reads only their usage logs, opens no network connections, and can be started by TokenPulse alone.')),
      h('li', {}, tr('Every page enforces a strict content security policy with Trusted Types, so text from a website can never run as code here.'))));
}

// ---------- page ----------

async function reload() {
  st = await ask('ui:state');
  S = normalize(st?.settings);
  await loadLanguage(S.language);
  applyDocument();
  try {
    const { origins = [] } = await chrome.permissions.getAll();
    st.statusAllowed = ['https://status.claude.com/*', 'https://status.openai.com/*'].every((o) => origins.includes(o));
  } catch { st.statusAllowed = false; }
  applyLook(S);
  render();
}

function render() {
  const isNew = location.hash === '#welcome';
  const on = st.enabled.length;
  const welcome = h('div', { class: 'banner' },
    h('div', { class: 'bannertext' },
      h('h1', {}, isNew ? tr('TokenPulse is installed') : tr('Settings')),
      h('p', {}, isNew
        ? tr('Every AI is on. Turn off any you don\'t use below, then pin TokenPulse from the puzzle-piece menu so the badge stays in view.')
        : tr('$1$2. Everything here saves as you change it.', on ? trn(on, '1 AI on', '$1 AIs on') : tr('No AIs on yet'), st.agents?.status?.state === 'connected' ? tr(', coding agents connected') : ''))));
  mount($('#main'), welcome, sitesSection(), agentsSection(), lookSection(), panelSection(), pillSection(), badgeSection(), budgetsSection(), alertsSection(), peakSection(), costSection(), statusSection(), dataSection());
  if (location.hash && location.hash !== '#welcome') document.querySelector(location.hash)?.scrollIntoView();
}

mount($('#logo'), logo(24));
reload();
