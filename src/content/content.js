// TokenPulse content script. Runs in an isolated world on AI sites the person enabled.
//
//   reads finished messages and asks the service worker to count their tokens
//   relays the page hook's signals after checking them
//   makes the few allow-listed requests the service worker asks for, with the page's sign-in
//   draws the pill
//
// It has no storage of its own and keeps no text. A finished message's text goes to the service
// worker once to be counted; here only a short fingerprint is kept to notice edits.

(() => {
  const SELF = Symbol.for('tokenpulse.content');
  if (globalThis[SELF]) return;
  globalThis[SELF] = true;

  const { provider, adapter } = globalThis.TP_ADAPTERS || {};
  if (!provider || !adapter) return;

  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const send = (msg) => {
    if (!alive()) return Promise.resolve(null);
    try { return chrome.runtime.sendMessage(msg).catch(() => null); } catch { return Promise.resolve(null); }
  };

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const CHAT = /^[A-Za-z0-9_-]{1,128}$/;
  const MODEL = /^[A-Za-z0-9._:-]{1,80}$/;
  const safeChat = (v) => (typeof v === 'string' && CHAT.test(v) ? v : null);
  const chatId = () => safeChat(adapter.chatId());
  const title = () => { try { return adapter.title(); } catch { return null; } };

  // ---------- allow-listed requests for the service worker ----------

  const ALLOWED = {
    claude: [
      ['GET', /^\/api\/organizations$/],
      ['GET', /^\/api\/organizations\/[0-9a-f-]{36}\/usage\?pace=1$/],
      ['GET', /^\/api\/organizations\/[0-9a-f-]{36}\/prepaid\/credits$/],
    ],
    grok: [['POST', /^\/rest\/rate-limits$/]],
  };
  const permitted = (method, path) => (ALLOWED[provider] || []).some(([m, re]) => m === method && re.test(path));

  async function doFetch(requests) {
    const out = {};
    for (const r of Array.isArray(requests) ? requests.slice(0, 6) : []) {
      if (!r || typeof r.path !== 'string' || !permitted(r.method, r.path)) continue;
      try {
        const res = await fetch(r.path, {
          method: r.method,
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: r.method === 'POST' && r.body ? JSON.stringify({ requestKind: String(r.body.requestKind || 'DEFAULT').slice(0, 40), modelName: String(r.body.modelName || '').slice(0, 80) }) : undefined,
          redirect: 'error',
        });
        const type = res.headers.get('content-type') || '';
        out[r.path] = { status: res.status, json: res.ok && type.includes('json') ? await res.json().catch(() => null) : null };
      } catch {
        out[r.path] = { status: 0, json: null };
      }
    }
    return out;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return false; // only the service worker
    if (msg?.type === 'tp:fetch') { doFetch(msg.requests).then(sendResponse); return true; }
    if (msg?.type === 'tp:state') pill.update(msg.state);
    if (msg?.type === 'tp:reply-cost') pill.replyCost(msg.session, msg.weekly);
    return false;
  });

  // ---------- signals from the page hook (untrusted) ----------

  const clampObj = (o, depth = 0) => {
    if (depth > 5 || o === null || typeof o !== 'object') return typeof o === 'string' ? o.slice(0, 200) : typeof o === 'number' || typeof o === 'boolean' ? o : null;
    if (Array.isArray(o)) return o.slice(0, 20).map((x) => clampObj(x, depth + 1));
    const out = {};
    for (const [k, v] of Object.entries(o).slice(0, 40)) if (/^[A-Za-z_][\w]{0,60}$/.test(k)) out[k] = clampObj(v, depth + 1);
    return out;
  };

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.__tokenpulse !== 1 || typeof d.type !== 'string') return;
    if (provider === 'claude' && (d.type === 'turn-start' || d.type === 'turn-end')) {
      const conv = typeof d.conversationId === 'string' && UUID.test(d.conversationId) ? d.conversationId : chatId();
      send({ type: `hr:${d.type}`, orgId: claudeOrg(), conversationId: conv, title: title(), visible: document.visibilityState === 'visible' });
    } else if (provider === 'grok' && d.type === 'grok-limits' && MODEL.test(d.model || '') && d.data && typeof d.data === 'object') {
      send({ type: 'grok:limits', model: d.model, kind: MODEL.test(d.kind || '') ? d.kind : null, data: clampObj(d.data) });
    } else if (provider === 'chatgpt' && d.type === 'chatgpt-init' && d.data && typeof d.data === 'object') {
      send({ type: 'chatgpt:init', data: clampObj(d.data) });
    } else if (provider === 'chatgpt' && d.type === 'codex-usage' && d.data && typeof d.data === 'object') {
      send({ type: 'chatgpt:codex', data: clampObj(d.data) });
    }
  });

  // ---------- Claude presence ----------

  function claudeOrg() {
    const m = document.cookie.match(/(?:^|;\s*)lastActiveOrg=([^;]+)/);
    const v = m ? decodeURIComponent(m[1]) : null;
    return v && UUID.test(v) ? v : null;
  }
  if (provider === 'claude') {
    const presence = (type) => send({ type, orgId: claudeOrg(), conversationId: chatId(), title: title(), visible: document.visibilityState === 'visible' })
      .then((r) => { if (r?.state) pill.update(r.state); });
    presence('hr:hello');
    setInterval(() => { if (document.visibilityState === 'visible') presence('hr:tick'); }, 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') presence('hr:tick'); });
  }

  // ---------- counting messages ----------

  const STABLE_MS = 1800;
  // A fingerprint of the text, so changes can be spotted without keeping the text itself.
  const fp = (str) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return `${str.length}:${(h >>> 0).toString(36)}`;
  };
  const tracked = new WeakMap(); // node -> { fp, changedAt, sent, tokens, history, role }
  let liveNodes = [];
  let chat = chatId();
  let fresh = true;          // the first non-empty scan after arriving on a chat marks history
  let firstKnown = null;     // earliest message node seen, to spot older messages loading above it
  let lastContext = -1;
  let contextTimer = null;
  let found = 0;
  let reported = -1;
  let pass = 0;

  function onNavigate() {
    const next = chatId();
    if (next === chat) return;
    // A brand-new chat gets its id after the first message: same nodes, same conversation.
    const continuing = liveNodes.some((n) => n.isConnected);
    chat = next;
    if (!continuing) { fresh = true; firstKnown = null; }
    lastContext = -1;
  }

  function scan() {
    if (!alive()) return;
    onNavigate();
    let list;
    try { list = adapter.messages(); } catch { list = []; }
    found = list.length;
    liveNodes = list.map((m) => m.node);
    const now = Date.now();
    const markHistory = fresh && list.length > 0;
    // Long chats: re-read only the last few messages on most passes. Older ones that were already
    // counted rarely change, and reading every message every second is slow on big threads.
    pass += 1;
    const full = pass % 8 === 0 || list.length <= 12;

    list.forEach((m, i) => {
      let t = tracked.get(m.node);
      if (t && t.sent === t.fp && !full && i < list.length - 4) return;
      const txt = adapter.text(m.node).replace(/\s+/g, ' ').trim();
      const f = fp(txt);
      if (!t) {
        const above = firstKnown && firstKnown.isConnected && (m.node.compareDocumentPosition(firstKnown) & Node.DOCUMENT_POSITION_FOLLOWING);
        t = { fp: f, changedAt: now, sent: null, tokens: 0, history: markHistory || !!above, role: m.role };
        tracked.set(m.node, t);
        if (!firstKnown || !firstKnown.isConnected || above) firstKnown = m.node;
      } else if (t.fp !== f) {
        t.fp = f;
        t.changedAt = now;
      }
      const stable = now - t.changedAt >= STABLE_MS && !(adapter.streaming(m.node) && i === list.length - 1);
      if (stable && txt && t.sent !== f) {
        t.sent = f;
        const sameBefore = list.slice(0, i).filter((x) => x.role === m.role && tracked.get(x.node)?.fp === f).length;
        // A reply that grows after it was counted replaces its earlier count instead of adding to it.
        send({ type: 'tok:count', chatId: chat, title: title(), role: m.role, text: txt, ordinal: sameBefore, activity: !t.history, replaces: t.tokens || 0 })
          .then((r) => {
            if (r && Number.isFinite(r.tokens)) { t.tokens = r.tokens; scheduleContext(); }
          });
      }
    });
    if (markHistory) fresh = false;

    if (found !== reported) {
      reported = found;
      send({ type: 'tp:reading', found, onChat: !!adapter.onChat() }).then((r) => { if (r?.state) pill.update(r.state); });
    }
  }

  function scheduleContext() {
    clearTimeout(contextTimer);
    contextTimer = setTimeout(() => {
      let total = 0, n = 0;
      for (const node of liveNodes) { const t = tracked.get(node); if (t?.tokens) { total += t.tokens; n += 1; } }
      pill.chatTokens(total);
      if (total !== lastContext && chat) {
        lastContext = total;
        send({ type: 'tok:context', chatId: chat, title: title(), tokens: total, messages: n });
      }
    }, 800);
  }

  setInterval(scan, 1200);
  scan();

  // ---------- the pill ----------

  const pill = (() => {
    let root, box, state = null, chatTotal = 0, expanded = false, dismissed = false;
    let costText = '', costUntil = 0;

    const css = `
      :host { all: initial; }
      .p {
        position: fixed; z-index: 2147483000; box-sizing: border-box;
        font: 400 12px/16px var(--font, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
        font-variant-numeric: tabular-nums; color: var(--ink); background: var(--bg);
        border: 1px solid var(--line); border-radius: 12px;
        box-shadow: 0 8px 24px -12px rgba(0, 0, 0, .35);
        padding: 8px 8px 8px 12px; user-select: none; cursor: grab; max-width: min(720px, calc(100vw - 32px));
        --bg: #FFFFFF; --ink: #1A1A1A; --muted: #5C5B57; --line: #E2E1DD; --track: #E8E7E3;
        --ok: #157A57; --warn: #9A6500; --danger: #C2362F; --a: #3EC6F5; --b: #8B5CF6; --c: #F062B8;
      }
      @media (prefers-color-scheme: dark) {
        .p:not([data-theme="light"]) { --bg: #1E1E1E; --ink: #ECEAE6; --muted: #A8A6A1; --line: #303030; --track: #2C2C2C;
             --ok: #3ED6A0; --warn: #F0B23E; --danger: #F0706A; }
      }
      .p[data-theme="dark"] { --bg: #1E1E1E; --ink: #ECEAE6; --muted: #A8A6A1; --line: #303030; --track: #2C2C2C;
           --ok: #3ED6A0; --warn: #F0B23E; --danger: #F0706A; }
      /* Matching the site: its own background and text colour, with greys mixed from the two. */
      .p.site { --bg: color-mix(in srgb, var(--site-ink) 5%, var(--site-bg)); --ink: var(--site-ink);
                --muted: color-mix(in srgb, var(--site-ink) 64%, var(--site-bg)); --line: color-mix(in srgb, var(--site-ink) 13%, var(--site-bg));
                --track: color-mix(in srgb, var(--site-ink) 11%, var(--site-bg)); }
      .p.site[data-theme="light"] { --ok: #157A57; --warn: #9A6500; --danger: #C2362F; }
      .p.site[data-theme="dark"] { --ok: #3ED6A0; --warn: #F0B23E; --danger: #F0706A; box-shadow: 0 8px 24px -12px rgba(0, 0, 0, .7); }
      .p.small { font-size: 11px; line-height: 14px; padding: 6px 6px 6px 8px; }
      .p.drag { cursor: grabbing; }
      .row { display: flex; align-items: center; gap: 8px 16px; flex-wrap: wrap; }
      .mark { width: 22px; height: 14px; flex: none; }
      .m { display: grid; gap: 4px; min-width: 96px; }
      .mh { display: flex; justify-content: space-between; gap: 8px; white-space: nowrap; }
      .n { color: var(--muted); }
      .v { font-weight: 600; }
      .bar { position: relative; height: 4px; border-radius: 2px; background: var(--track); }
      .f { position: absolute; inset: 0 auto 0 0; border-radius: 2px; background: var(--ok); }
      .f.warn { background: var(--warn); } .f.danger { background: var(--danger); }
      .tick { position: absolute; top: -2px; width: 2px; height: 8px; margin-left: -1px; border-radius: 1px; background: var(--ink); opacity: .6; }
      .stat { display: grid; gap: 2px; white-space: nowrap; }
      .pace { font-weight: 500; white-space: nowrap; }
      .pace.ahead { color: var(--warn); } .pace.done { color: var(--danger); } .pace.behind, .pace.ontrack { color: var(--ok); }
      .peak { padding: 2px 8px; border-radius: 8px; background: color-mix(in srgb, var(--warn) 16%, transparent); color: var(--ink); white-space: nowrap; }
      .cost { white-space: nowrap; font-weight: 500; }
      .stat.full .v { color: var(--warn); }
      .x { all: unset; color: var(--muted); cursor: pointer; width: 20px; height: 20px; display: grid; place-items: center; border-radius: 6px; }
      .x:hover { color: var(--ink); background: var(--track); }
      .x:focus-visible { outline: 2px solid var(--b); outline-offset: 1px; }
      .more { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); display: grid; gap: 4px; }
      .more p { margin: 0; color: var(--muted); }
      .more b { color: var(--ink); font-weight: 500; }
      .hide { display: none !important; }
      .mark .run { stroke-dasharray: 28 72; stroke-dashoffset: 100; animation: run var(--beat, 2s) linear infinite; }
      @keyframes run { to { stroke-dashoffset: 0; } }
      @media (prefers-reduced-motion: reduce) { .mark .run { animation: none; stroke-dasharray: none; } }
    `;

    const el = (tag, cls, txt) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (txt != null) e.textContent = txt;
      return e;
    };
    const svg = (tag, attrs) => {
      const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      return e;
    };

    function short(n) {
      if (state?.numbers === 'full') return Math.round(n).toLocaleString();
      if (n < 1000) return String(Math.round(n));
      if (n < 10000) return `${(n / 1000).toFixed(1)}k`;
      if (n < 1e6) return `${Math.round(n / 1000)}k`;
      return `${(n / 1e6).toFixed(1)}M`;
    }
    const clock = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const PACE = { ahead: 'Ahead of pace', ontrack: 'On track', behind: 'Behind pace', done: 'Limit reached', unknown: '' };

    function build() {
      const host = document.createElement('tokenpulse-pill');
      root = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = css;
      box = el('div', 'p hide');
      box.setAttribute('role', 'status');
      box.setAttribute('aria-live', 'polite');
      root.append(style, box);
      (document.body || document.documentElement).append(host);
      observeLook();
      look = readLook();
      lookKey = `${look.bg}|${look.ink}|${look.font}`;
      drag();
      box.addEventListener('click', (e) => {
        if (e.target.closest('.x') || box.dataset.dragged === '1') return;
        expanded = !expanded;
        render();
      });
    }

    function mark() {
      const s = svg('svg', { viewBox: '0 0 22 14', class: 'mark', 'aria-hidden': 'true' });
      const defs = svg('defs', {});
      const g = svg('linearGradient', { id: 'tpg', x1: '0', x2: '1', y1: '0', y2: '0' });
      g.append(svg('stop', { offset: '0', 'stop-color': '#3EC6F5' }), svg('stop', { offset: '.55', 'stop-color': '#8B5CF6' }), svg('stop', { offset: '1', 'stop-color': '#F062B8' }));
      defs.append(g);
      s.append(defs,
        svg('path', { d: 'M1 7h5l2-4 3 9 2.5-7 1.5 2H21', fill: 'none', stroke: 'url(#tpg)', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '.35' }),
        svg('path', { class: 'run', pathLength: '100', d: 'M1 7h5l2-4 3 9 2.5-7 1.5 2H21', fill: 'none', stroke: 'url(#tpg)', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      // The pulse runs faster the further ahead of pace you are.
      const pace = (state?.limits || [])[0]?.pace || state?.budget?.status;
      s.style.setProperty('--beat', `${{ behind: 2.6, ontrack: 2, ahead: 1.1, done: 0.7 }[pace] || 2.2}s`);
      return s;
    }

    function meter(l) {
      const m = el('div', 'm');
      m.title = `${l.title}: ${l.percent}% used${l.resetsAt ? `, resets ${clock(l.resetsAt)}` : ''}`;
      const head = el('div', 'mh');
      head.append(el('span', 'n', l.label), el('span', 'v', l.remaining != null ? `${l.remaining} left` : `${Math.round(l.percent)}%`));
      const bar = el('div', 'bar');
      const f = el('div', `f ${l.level}`);
      f.style.width = `${Math.min(100, l.percent)}%`;
      bar.append(f);
      if (Number.isFinite(l.elapsed)) { const t = el('div', 'tick'); t.style.left = `${l.elapsed}%`; bar.append(t); }
      m.append(head, bar);
      return m;
    }

    function stat(name, value) {
      const s = el('div', 'stat');
      s.append(el('span', 'n', name), el('span', 'v', value));
      return s;
    }

    // ---------- matching the site's own look ----------

    let look = null;      // { bg, ink, dark, font } read from the page
    let lookKey = '';
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    // Any CSS colour (rgb, hsl, oklch, color()) to [r, g, b, a] in 0..255, through a 1-pixel canvas.
    function rgba(c) {
      if (!c || c === 'transparent') return null;
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = '#000'; probe.fillStyle = c;
      probe.fillRect(0, 0, 1, 1);
      const d = probe.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3]];
    }
    const lum = ([r, g, b]) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const rgbStr = (c) => `rgb(${c[0]} ${c[1]} ${c[2]})`;

    // The first solid background behind a point on the page, skipping TokenPulse itself.
    function solidBehind(x, y) {
      let el = document.elementsFromPoint(x, y).find((e) => e.tagName !== 'TOKENPULSE-PILL') || document.body;
      for (; el && el.nodeType === 1; el = el.parentElement) {
        const c = rgba(getComputedStyle(el).backgroundColor);
        if (c && c[3] > 200) return { bg: c, el };
      }
      return null;
    }

    function readLook() {
      const pts = [[0.5, 0.12], [0.08, 0.5], [0.92, 0.5], [0.5, 0.5]];
      const votes = new Map();
      for (const [fx, fy] of pts) {
        const hit = solidBehind(innerWidth * fx, innerHeight * fy);
        if (!hit) continue;
        const k = hit.bg.slice(0, 3).join(',');
        const v = votes.get(k) || { n: 0, bg: hit.bg };
        v.n += 1;
        votes.set(k, v);
      }
      const root = rgba(getComputedStyle(document.body || document.documentElement).backgroundColor);
      let bg = [...votes.values()].sort((a, b) => b.n - a.n)[0]?.bg || (root && root[3] > 200 ? root : null);
      if (!bg) bg = matchMedia('(prefers-color-scheme: dark)').matches ? [24, 24, 24, 255] : [255, 255, 255, 255];
      const dark = lum(bg) < 0.25;
      let ink = rgba(getComputedStyle(document.body || document.documentElement).color);
      // Keep text readable even when the page's default colour is not meant for its background.
      if (!ink || contrast(ink, bg) < 7) ink = dark ? [236, 234, 230, 255] : [26, 26, 26, 255];
      const fam = getComputedStyle(document.body || document.documentElement).fontFamily || '';
      const font = /^[\w\s"',.-]{1,300}$/.test(fam) ? fam : '';
      return { bg, ink, dark, font };
    }

    function applyTheme(matchSite) {
      if (!matchSite) {
        box.classList.remove('site');
        box.style.removeProperty('--font');
        // Follow the theme chosen in TokenPulse; "system" leaves it to the browser.
        if (state.theme === 'light' || state.theme === 'dark') box.dataset.theme = state.theme; else delete box.dataset.theme;
        return;
      }
      if (!look) look = readLook();
      box.classList.add('site');
      box.dataset.theme = look.dark ? 'dark' : 'light';
      box.style.setProperty('--site-bg', rgbStr(look.bg));
      box.style.setProperty('--site-ink', rgbStr(look.ink));
      if (look.font) box.style.setProperty('--font', look.font); else box.style.removeProperty('--font');
    }

    // Sites switch theme with a class or attribute on <html> or <body>, or follow the system.
    let lookTimer = null;
    function relook() {
      clearTimeout(lookTimer);
      lookTimer = setTimeout(() => {
        if (!box || state?.pill?.look === 'app') return;
        const next = readLook();
        const key = `${next.bg}|${next.ink}|${next.font}`;
        if (key === lookKey) return;
        lookKey = key;
        look = next;
        render();
      }, 250);
    }
    const watch = new MutationObserver(relook);
    const observeLook = () => {
      for (const el of [document.documentElement, document.body]) if (el) watch.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-mode', 'data-color-mode'] });
    };
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', relook);
    setInterval(relook, 5000);

    function render() {
      if (!box || !state || dismissed) return;
      const P = state.pill || {};
      const items = P.items || {};
      const hidden = P.show === false || (P.hideOn || []).includes(provider);
      box.classList.toggle('hide', hidden);
      if (hidden) return;
      box.classList.toggle('small', P.size === 'small');
      applyTheme(P.look !== 'app');
      box.style.opacity = String((P.opacity || 100) / 100);
      place(P.pos);

      const row = el('div', 'row');
      row.append(mark());
      if (items.limits !== false) for (const l of state.limits || []) row.append(meter(l));
      if (items.limits !== false && state.blocked) row.append(stat('Limit reached', state.blocked.resetsAt ? `until ${clock(state.blocked.resetsAt)}` : state.blocked.label));

      const lead = (state.limits || [])[0];
      const paceKey = lead?.pace || state.budget?.status;
      if (items.pace !== false && paceKey && PACE[paceKey]) {
        const p = el('span', `pace ${paceKey}`, PACE[paceKey]);
        p.title = lead ? `${lead.title}: ${Math.round(lead.percent)}% used with ${Math.round(lead.elapsed ?? 0)}% of the window gone` : 'Against your daily token budget';
        row.append(p);
      }
      if (items.chat !== false && chatTotal > 0) {
        const share = items.context !== false && state.context ? Math.round((chatTotal / state.context) * 100) : null;
        const c = stat('This chat', `${short(chatTotal)} tokens${share !== null ? `, ${Math.max(1, share)}%` : ''}`);
        if (share !== null) c.title = `About ${Math.max(1, share)}% of the roughly ${short(state.context)}-token conversation length this app works with. Long chats get slower and forget early details; start a new one when this nears 100%.`;
        if (share !== null && share >= 80) c.classList.add('full');
        row.append(c);
      }
      if (items.today !== false && state.today) row.append(stat('Today', short(state.today.all)));
      if (items.peak !== false && state.peak?.active) {
        const pk = el('span', 'peak', `Peak until ${clock(state.peak.end)}`);
        pk.title = 'Claude peak hours: a 5-hour session runs out faster now. Weekly limits are not affected.';
        row.append(pk);
      }
      if (costText && Date.now() < costUntil) {
        const cost = el('span', 'cost on', costText);
        row.append(cost);
      }
      const x = el('button', 'x');
      const xi = svg('svg', { viewBox: '0 0 24 24', width: '14', height: '14', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'aria-hidden': 'true' });
      xi.append(svg('path', { d: 'M6 6l12 12M18 6 6 18' }));
      x.append(xi);
      x.setAttribute('aria-label', 'Hide the TokenPulse pill on this site until the next page load');
      x.addEventListener('click', (e) => { e.stopPropagation(); dismissed = true; box.classList.add('hide'); });
      row.append(x);

      const kids = [row];
      if (expanded) {
        const more = el('div', 'more');
        for (const l of state.limits || []) {
          const p = el('p');
          const b = el('b', null, `${l.title}: `);
          p.append(b, `${Math.round(l.percent)}% used${l.resetsAt ? `, resets ${clock(l.resetsAt)}` : ''}${PACE[l.pace] ? `. ${PACE[l.pace]}` : ''}`);
          more.append(p);
        }
        if (state.budget) {
          const p = el('p');
          p.append(el('b', null, 'Daily budget: '), `${short(state.budget.spent)} of ${short(state.budget.budget)} tokens. ${PACE[state.budget.status] || ''}`);
          more.append(p);
        }
        if (state.today) {
          const p = el('p');
          p.append(el('b', null, 'Today: '), `${short(state.today.site)} here, ${short(state.today.all)} across all AIs`);
          more.append(p);
        }
        if (chatTotal > 0 && state.context) {
          const p = el('p');
          p.append(el('b', null, 'This chat: '), `${short(chatTotal)} tokens on the page, about ${Math.max(1, Math.round((chatTotal / state.context) * 100))}% of a ${short(state.context)}-token conversation`);
          more.append(p);
        }
        if (state.peak) {
          const p = el('p');
          p.append(el('b', null, 'Claude peak hours: '), state.peak.active ? `now, until ${clock(state.peak.end)}` : state.peak.next ? `next from ${new Date(state.peak.next).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'none scheduled');
          more.append(p);
        }
        if (state.reading === 0) more.append(el('p', null, 'TokenPulse cannot find messages on this page layout yet.'));
        kids.push(more);
      }
      box.replaceChildren(...kids);
    }

    function place(pos) {
      const s = box.style;
      s.left = s.top = s.right = s.bottom = '';
      if (pos) {
        s.left = `${Math.min(Math.max(0, pos.x), innerWidth - 80)}px`;
        s.top = `${Math.min(Math.max(0, pos.y), innerHeight - 40)}px`;
      } else { s.right = '16px'; s.bottom = '96px'; }
    }

    function drag() {
      let sx = null, sy, ox, oy, moved;
      box.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.x')) return;
        const r = box.getBoundingClientRect();
        sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top; moved = false;
        box.dataset.dragged = '0';
        box.setPointerCapture(e.pointerId);
      });
      box.addEventListener('pointermove', (e) => {
        if (sx === null) return;
        const dx = e.clientX - sx, dy = e.clientY - sy;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        moved = true;
        box.classList.add('drag');
        box.dataset.dragged = '1';
        const s = box.style;
        s.right = s.bottom = '';
        s.left = `${ox + dx}px`; s.top = `${oy + dy}px`;
      });
      box.addEventListener('pointerup', () => {
        if (sx === null) return;
        box.classList.remove('drag');
        if (moved && state?.pill) {
          const r = box.getBoundingClientRect();
          state.pill.pos = { x: Math.max(0, Math.round(r.left)), y: Math.max(0, Math.round(r.top)) };
          send({ type: 'tp:pill-pos', x: state.pill.pos.x, y: state.pill.pos.y });
        }
        sx = null;
        setTimeout(() => { box.dataset.dragged = '0'; }, 0);
      });
    }

    function update(next) {
      if (!next || next.provider !== provider) return;
      if (!box) build();
      state = next;
      state.reading = adapter.onChat() ? found : null;
      render();
    }

    function chatTokens(n) {
      chatTotal = n;
      render();
    }

    function replyCost(session, weekly) {
      if (!box || !state || state.pill?.items?.lastReply === false) return;
      const r = (x) => (x < 10 ? Math.round(x * 10) / 10 : Math.round(x));
      const parts = [session > 0 ? `+${r(session)}% session` : null, weekly > 0 ? `+${r(weekly)}% week` : null].filter(Boolean);
      costText = parts.length ? `Last reply ${parts.join(', ')}` : 'Last reply under 1%';
      costUntil = Date.now() + 9000;
      render();
      setTimeout(render, 9100);
    }

    setInterval(() => render(), 60000);
    addEventListener('resize', () => render());
    return { update, chatTokens, replyCost };
  })();
})();
