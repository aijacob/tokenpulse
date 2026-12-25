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
  const QUIET = adapter.quiet === true;

  // Everything that keeps running is tied to `life`, so turning the site off stops this copy at once
  // instead of at the next reload: no more reading, counting or drawing.
  const life = new AbortController();
  const timers = [];
  const every = (fn, ms) => timers.push(setInterval(fn, ms));
  const alive = () => { try { return !life.signal.aborted && !!chrome.runtime?.id; } catch { return false; } };
  function stop() {
    if (life.signal.aborted) return;
    life.abort();
    for (const t of timers) clearInterval(t);
    try { chrome.runtime.onMessage.removeListener(onWorker); } catch { /* already disconnected */ }
    retire();
    globalThis[SELF] = false; // a new copy may start if the site is turned back on
  }
  const send = (msg) => {
    if (!alive()) return Promise.resolve(null);
    try { return chrome.runtime.sendMessage(msg).then((r) => { if (r?.stop === true) { stop(); return null; } return r; }, () => null); } catch { return Promise.resolve(null); }
  };

  // The person's language. The service worker sends the table for it; until it arrives, and for any
  // string it lacks, the English shows. N_ marks a string that is translated where it is shown.
  let STRINGS = {}, LANG = 'en', DIR = 'ltr';
  const tr = (text, ...args) => {
    const s = typeof STRINGS[text] === 'string' && STRINGS[text] ? STRINGS[text] : text;
    return args.length ? s.replace(/\$(\d)/g, (m, i) => String(args[i - 1] ?? '')) : s;
  };
  const trn = (n, one, other, ...rest) => {
    const v = STRINGS[other];
    const fill = (x) => x.replace(/\$(\d)/g, (m, i) => String([n, ...rest][i - 1] ?? ''));
    if (v && typeof v === 'object') {
      let cat = 'other';
      try { cat = new Intl.PluralRules(locale()).select(n); } catch { /* other */ }
      return fill(v[cat] || v.other || other);
    }
    return fill(n === 1 ? (STRINGS[one] || one) : (v || other));
  };
  const N_ = (s) => s;
  const locale = () => (LANG === 'ar' ? 'ar-u-nu-latn' : LANG.replace('_', '-'));
  let langWant = 'en';
  function loadStrings(code, then) {
    langWant = code;
    send({ type: 'tp:strings' }).then((r) => {
      if (!r?.ok || r.lang !== langWant) return;
      STRINGS = r.table || {}; LANG = r.lang; DIR = r.dir === 'rtl' ? 'rtl' : 'ltr';
      then?.();
    });
  }

  // TokenPulse's boxes on the page. When the extension updates or reloads, Chrome starts a new copy
  // of this script but leaves the old copy's boxes on the page, so a second bar appeared until the
  // page was refreshed. The new copy removes boxes it did not make, and an old copy that finds
  // itself disconnected takes its own away and stops drawing.
  const HOSTS = 'tokenpulse-pill, tokenpulse-bar, tokenpulse-side, tokenpulse-top';
  const mine = new WeakSet();
  // Hidden rather than removed: an old copy from before this fix puts back a box that disappears.
  const sweep = () => { for (const n of document.querySelectorAll(HOSTS)) if (!mine.has(n) && n.style.display !== 'none') n.style.setProperty('display', 'none', 'important'); };
  let retired = false;
  // TokenPulse's Claude Code plugin draws a bar of its own above Claude's message box, in the app and
  // on claude.ai. Where this extension shows its own, the plugin's steps aside so there is one bar.
  // Only TokenPulse's is touched, by the plugin name on its buttons; other plugins' rows stay.
  const yielded = new Set();
  let stepping = false;
  const inside = new WeakSet(); // rows whose own content is being watched
  function pluginBar(step) {
    stepping = step && provider === 'claude';
    for (const n of yielded) if (!step || !n.isConnected) { n.style.removeProperty('display'); yielded.delete(n); }
    if (!step || provider !== 'claude') return;
    for (const row of document.querySelectorAll('[data-plugin-drawn="AbovePrompt"]')) {
      // A row goes in empty and is drawn a moment later, so what is inside it is watched too.
      if (row.shadowRoot && !inside.has(row)) { inside.add(row); redraw.observe(row.shadowRoot, { childList: true, subtree: true }); }
      if (!row.shadowRoot?.querySelector('[data-press-plugin="tokenpulse"]')) continue;
      const site = row.closest('[data-engine-site]');
      // The frame around the rows goes too when there is no other plugin's row in it: the site, and
      // the padded box claude.ai draws around it.
      let box = row;
      if (site && site.querySelectorAll('[data-plugin-drawn]').length === 1) {
        const frame = site.parentElement;
        box = frame && frame !== document.body && frame.children.length === 1 && !frame.hasAttribute('data-composer-block-stack') ? frame : site;
      }
      for (const n of yielded) if (n !== box && n.contains(row)) { n.style.removeProperty('display'); yielded.delete(n); }
      if (box.style.display !== 'none') box.style.setProperty('display', 'none', 'important');
      yielded.add(box);
    }
  }
  // Claude redraws its message box and the rows above it as you work. These run before the page is
  // painted, so neither a second bar nor a missing one is seen in between.
  let onRedraw = null;
  const redraw = new MutationObserver((list) => {
    if (retired || !list.some((m) => m.addedNodes.length || m.removedNodes.length)) return;
    if (stepping) pluginBar(true);
    onRedraw?.();
  });
  redraw.observe(document.documentElement, { childList: true, subtree: true });
  const retire = () => {
    retired = true;
    redraw.disconnect();
    pluginBar(false);
    for (const n of document.querySelectorAll(HOSTS)) if (mine.has(n)) n.remove();
  };
  sweep();
  // Until the message box and the settings are in, the bar is on its way: hold its place rather than
  // show the pill or the plugin's bar for a moment first.
  const HOLD_MS = 8000;
  let missingSince = Date.now();
  if (provider === 'claude') { pluginBar(true); timers.push(setTimeout(() => { if (!pill.ready() && !retired) pluginBar(false); }, HOLD_MS)); }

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
      ['GET', /^\/api\/organizations\/[0-9a-f-]{36}\/chat_conversations\/[0-9a-f-]{36}\?tree=True&rendering_mode=messages&render_all_tools=true$/],
      ['GET', /^\/api\/organizations\/[0-9a-f-]{36}\/projects\/[0-9a-f-]{36}$/],
      ['GET', /^\/api\/organizations\/[0-9a-f-]{36}\/projects\/[0-9a-f-]{36}\/docs$/],
    ],
    grok: [['POST', /^\/rest\/rate-limits$/]],
    cursor: [['POST', /^\/api\/dashboard\/get-current-period-usage$/], ['GET', /^\/api\/usage-summary$/], ['POST', /^\/api\/dashboard\/get-sand-usage-status$/]],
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
          body: r.method !== 'POST' ? undefined : provider === 'cursor' ? '{}' : r.body ? JSON.stringify({ requestKind: String(r.body.requestKind || 'DEFAULT').slice(0, 40), modelName: String(r.body.modelName || '').slice(0, 80) }) : undefined,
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

  function onWorker(msg, sender, sendResponse) {
    if (sender.id !== chrome.runtime.id || sender.tab) return false; // only the service worker
    if (msg?.type === 'tp:stop') { stop(); return false; }
    if (msg?.type === 'tp:ping') { sendResponse('pong'); return false; }
    if (msg?.type === 'tp:fetch') { doFetch(msg.requests).then(sendResponse); return true; }
    if (msg?.type === 'tp:state') pill.update(msg.state);
    if (msg?.type === 'tp:reply-cost') pill.replyCost(msg.session, msg.weekly);
    if (msg?.type === 'tp:transcript') { sendResponse(QUIET ? null : pill.handoffFor(msg.to === 'cursor' ? 'cursor' : null)); return false; }
    if (msg?.type === 'tp:prefill' && typeof msg.text === 'string') { pill.prefill(msg.text.slice(0, 400000), 0, true); sendResponse(true); return false; }
    return false;
  }
  chrome.runtime.onMessage.addListener(onWorker);

  // ---------- signals from the page hook (untrusted) ----------

  const clampObj = (o, depth = 0) => {
    if (depth > 5 || o === null || typeof o !== 'object') return typeof o === 'string' ? o.slice(0, 200) : typeof o === 'number' || typeof o === 'boolean' ? o : null;
    if (Array.isArray(o)) return o.slice(0, 20).map((x) => clampObj(x, depth + 1));
    const out = {};
    for (const [k, v] of Object.entries(o).slice(0, 40)) if (/^[A-Za-z_][\w]{0,60}$/.test(k) && k !== '__proto__') out[k] = clampObj(v, depth + 1);
    return out;
  };

  // Any script on the page can post these, so a flood of them is dropped: a real page sends a few a minute.
  const SIGNALS_MAX = 60;
  let signals = [];
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.__tokenpulse !== 1 || typeof d.type !== 'string') return;
    const now = Date.now();
    signals = signals.filter((t) => t > now - 60000);
    if (signals.length >= SIGNALS_MAX) return;
    signals.push(now);
    if (provider === 'claude' && (d.type === 'turn-start' || d.type === 'turn-end')) {
      const conv = typeof d.conversationId === 'string' && UUID.test(d.conversationId) ? d.conversationId : chatId();
      send({ type: `hr:${d.type}`, orgId: claudeOrg(), conversationId: conv, title: title(), visible: document.visibilityState === 'visible' });
      if (d.type === 'turn-end') scheduleFull(3000);
    } else if (provider === 'grok' && d.type === 'grok-limits' && MODEL.test(d.model || '') && d.data && typeof d.data === 'object') {
      send({ type: 'grok:limits', model: d.model, kind: MODEL.test(d.kind || '') ? d.kind : null, data: clampObj(d.data) });
    } else if (provider === 'chatgpt' && d.type === 'chatgpt-init' && d.data && typeof d.data === 'object') {
      send({ type: 'chatgpt:init', data: clampObj(d.data) });
    } else if (provider === 'chatgpt' && d.type === 'codex-usage' && d.data && typeof d.data === 'object') {
      send({ type: 'chatgpt:codex', data: clampObj(d.data) });
    }
  }, { signal: life.signal });

  // ---------- Claude presence ----------

  function claudeOrg() {
    const m = document.cookie.match(/(?:^|;\s*)lastActiveOrg=([^;]+)/);
    let v = null;
    try { v = m ? decodeURIComponent(m[1]) : null; } catch { /* not a valid value */ }
    return v && UUID.test(v) ? v : null;
  }
  if (provider === 'claude') {
    const presence = (type) => send({ type, orgId: claudeOrg(), conversationId: chatId(), title: title(), visible: document.visibilityState === 'visible' })
      .then((r) => { if (r?.state) pill.update(r.state); });
    presence('hr:hello');
    every(() => { if (document.visibilityState === 'visible') presence('hr:tick'); }, 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { presence('hr:tick'); scheduleFull(1500); } }, { signal: life.signal });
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
    pill.fullContext(null);
    scheduleFull(1500);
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
    if (draftShown && !composerText()) { draftShown = false; pill.draft(0); }

    if (found !== reported) {
      reported = found;
      send({ type: 'tp:reading', found, onChat: !!adapter.onChat() }).then((r) => { if (r?.state) pill.update(r.state); });
    }
  }

  function scheduleContext() {
    clearTimeout(contextTimer);
    contextTimer = setTimeout(() => {
      // Running totals, in page order. Each reply has the AI read everything before it again, so
      // "re-read" adds up the conversation's length at every reply.
      let total = 0, n = 0, mine = 0, theirs = 0, replies = 0, reread = 0, biggest = 0, lastReply = 0;
      for (const node of liveNodes) {
        const t = tracked.get(node);
        if (!t?.tokens) continue;
        if (t.role !== 'user') { reread += total; replies += 1; lastReply = t.tokens; theirs += t.tokens; } else mine += t.tokens;
        total += t.tokens; n += 1;
        if (t.tokens > biggest) biggest = t.tokens;
      }
      pill.chatTokens(total, { mine, theirs, messages: n, replies, reread, biggest, lastReply });
      if (total !== lastContext && chat) {
        lastContext = total;
        send({ type: 'tok:context', chatId: chat, title: title(), tokens: total, messages: n });
        scheduleFull(4000);
      }
    }, 800);
  }

  // ---------- everything Claude reads each turn (claude.ai) ----------
  // The service worker reads claude.ai's own copy of the open chat (files, tool results, images,
  // project knowledge), counts it and sends back only the totals.

  let fullTimer = null, fullBusy = false;
  function scheduleFull(ms = 1500) {
    if (provider !== 'claude') return;
    clearTimeout(fullTimer);
    fullTimer = setTimeout(async () => {
      const id = chatId();
      if (!id || !UUID.test(id) || document.visibilityState !== 'visible') return;
      if (fullBusy) { scheduleFull(2000); return; }
      fullBusy = true;
      const r = await send({ type: 'hr:context', orgId: claudeOrg(), conversationId: id });
      fullBusy = false;
      if (chatId() === id) pill.fullContext(r?.context ? { ...r.context, chat: id } : null);
    }, ms);
  }

  // ---------- the message being typed ----------
  // Counted like a finished message: the text goes to the service worker once, nothing is kept.

  let draftTimer = null, draftSeq = 0, draftShown = false;
  function composerText() {
    const i = adapter.composerInput?.();
    if (!i) return '';
    return String(i.tagName === 'TEXTAREA' ? i.value : i.innerText || '').trim();
  }
  function scheduleDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(async () => {
      const seq = ++draftSeq;
      const t = composerText().slice(0, 400000);
      if (!t || pill.wants('draft') === false) { draftShown = false; pill.draft(0); return; }
      const r = await send({ type: 'tok:draft', text: t });
      if (seq === draftSeq && Number.isFinite(r?.tokens)) { draftShown = r.tokens > 0; pill.draft(r.tokens); }
    }, 450);
  }
  document.addEventListener('input', (e) => {
    const i = adapter.composerInput?.();
    if (i && e.target instanceof Node && (i === e.target || i.contains(e.target))) scheduleDraft();
  }, { capture: true, signal: life.signal });

  // Sites with no chat to read (Cursor's dashboard) only answer the service worker's requests.
  if (QUIET) send({ type: 'tp:hello' });
  else {
    every(scan, 1200);
    scan();
    scheduleFull(2000);
  }
  // A conversation moved here from another AI waits in the service worker for this tab only.
  // Ask once the message box is on the page, so a half-loaded page never collects it.
  (function collect(tries = 0) {
    if (!adapter.composerInput?.()) { if (tries < 40) setTimeout(() => collect(tries + 1), 500); return; }
    send({ type: 'tp:pending' }).then((r) => {
      if (typeof r?.text === 'string' && r.text) pill.prefill(r.text);
      if (r?.from) pill.setReturn(r.from);
    });
  })();

  // ---------- the pill ----------

  const pill = (() => {
    let root, box, state = null, chatTotal = 0, chatParts = null, expanded = false, dismissed = false, quickOpen = false;
    let costText = '', costUntil = 0;
    let fullCtx = null, draftN = 0, topNote = '', topNoteTimer = null;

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
      .rt { margin-top: 3px; font-size: 11px; line-height: 13px; color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
      .rt.later { visibility: hidden; }
      .p:hover .rt.later, .p:focus-within .rt.later, .p.open .rt.later { visibility: visible; }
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
      if (state?.numbers === 'full') return Math.round(n).toLocaleString(locale());
      if (n < 1000) return String(Math.round(n));
      if (n < 10000) return `${(n / 1000).toFixed(1)}k`;
      if (n < 1e6) return `${Math.round(n / 1000)}k`;
      return `${(n / 1e6).toFixed(1)}M`;
    }
    const clock = (t) => new Date(t).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
    const PACE_TEXT = { ahead: N_('Ahead of pace'), ontrack: N_('On track'), behind: N_('Behind pace'), done: N_('Limit reached'), unknown: '' };
    const PACE = new Proxy(PACE_TEXT, { get: (o, k) => (o[k] ? tr(o[k]) : o[k]) });

    function build() {
      const host = document.createElement('tokenpulse-pill');
      mine.add(host);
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
      m.title = l.count ? `${l.title}${l.resetsAt ? tr(', resets $1', new Date(l.resetsAt).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : ''}` : tr('$1: $2% used$3', l.title, l.percent, l.resetsAt ? tr(', resets $1', clock(l.resetsAt)) : '');
      const head = el('div', 'mh');
      head.append(el('span', 'n', tr(l.label)), el('span', 'v', l.remaining != null ? tr('$1 left', l.remaining) : `${Math.round(l.percent)}%`));
      m.append(head);
      // Counts with no known total (ChatGPT's features) have no bar.
      if (l.percent != null) {
        const bar = el('div', 'bar');
        const f = el('div', `f ${l.level}`);
        f.style.width = `${Math.min(100, l.percent)}%`;
        bar.append(f);
        if (Number.isFinite(l.elapsed)) { const t = el('div', 'tick'); t.style.left = `${l.elapsed}%`; bar.append(t); }
        m.append(bar);
      }
      // The session countdown always shows; longer windows show theirs on hover or when expanded.
      if (l.resetsAt && state.pill?.items?.resets !== false) m.append(el('div', `rt${l.label === 'Week' || (l.count && l.remaining > 1) ? ' later' : ''}`, tr('resets in $1', left(l.resetsAt))));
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
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', relook, { signal: life.signal });
    every(relook, 5000);
    life.signal.addEventListener('abort', () => watch.disconnect());

    function render() {
      if (retired) return;
      if (!alive()) { retire(); return; }
      if (!box || !state) return;
      for (const n of document.querySelectorAll(HOSTS)) if (mine.has(n) && n.dir !== DIR) { n.dir = DIR; n.lang = locale(); }
      const P = state.pill || {};
      const items = P.items || {};
      // Cursor's dashboard has no chat: only the left-panel section shows there.
      const off = QUIET || P.show === false || (P.hideOn || []).includes(provider);
      const docked = drawDocks(off);
      const held = holding(off, docked);
      drawn = `${docked}|${held}`;
      if (dismissed) { pluginBar(docked || held); return; }
      // With the bar in the message box, the floating pill steps aside; it returns if the box stays missing.
      const hidden = off || (P.placement !== 'floating' && (docked || held));
      box.classList.toggle('hide', hidden);
      pluginBar(held || showing());
      if (hidden) return;
      box.classList.toggle('small', P.size === 'small');
      applyTheme(P.look !== 'app');
      box.style.opacity = String((P.opacity || 100) / 100);
      place(P.pos);

      box.classList.toggle('open', expanded);
      const row = el('div', 'row');
      row.append(mark());
      if (items.limits !== false) for (const l of state.limits || []) row.append(meter(l));
      if (items.limits !== false && state.blocked) row.append(stat(tr('Limit reached'), state.blocked.resetsAt ? tr('until $1', clock(state.blocked.resetsAt)) : tr(state.blocked.label)));

      const lead = urgent(state.limits);
      const paceKey = lead?.pace || state.budget?.status;
      if (items.pace !== false && paceKey && PACE[paceKey]) {
        // Name the limit, so a pace word next to one bar is never read as being about another.
        const p = el('span', `pace ${paceKey}`, lead && (state.limits || []).length > 1 ? `${tr(lead.label)}: ${PACE[paceKey].toLowerCase()}` : PACE[paceKey]);
        p.title = lead ? tr('$1: $2% used with $3% of the window gone', lead.title, Math.round(lead.percent), Math.round(lead.elapsed ?? 0)) : tr('Against your daily token budget');
        row.append(p);
      }
      if (items.chat !== false && chatTotal > 0 && P.topMeter === false) {
        const share = items.context !== false && state.context ? Math.round((chatTotal / state.context) * 100) : null;
        const c = stat(tr('This chat'), tr('$1 tokens$2', short(chatTotal), share !== null ? `, ${Math.max(1, share)}%` : ''));
        if (share !== null) c.title = tr('About $1% of the roughly $2-token conversation length this app works with. Long chats get slower and forget early details; start a new one when this nears 100%.', Math.max(1, share), short(state.context));
        if (share !== null && share >= 80) c.classList.add('full');
        row.append(c);
      }
      if (items.today !== false && state.today?.all > 0) {
        const t = stat(tr('Tokens today'), short(state.today.all));
        t.title = tr('Tokens in your AI chats today, counted from the text on the page, across every AI you turned on in TokenPulse.');
        row.append(t);
      }
      if (items.peak !== false && state.peak?.active) {
        const pk = el('span', 'peak', tr('Peak until $1', clock(state.peak.end)));
        pk.title = tr('Claude peak hours: a 5-hour session runs out faster now. Weekly limits are not affected.');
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
      x.setAttribute('aria-label', tr('Hide the TokenPulse pill on this site until the next page load'));
      x.addEventListener('click', (e) => { e.stopPropagation(); dismissed = true; box.classList.add('hide'); });
      row.append(x);

      const kids = [row];
      if (expanded) {
        const more = el('div', 'more');
        for (const l of state.limits || []) {
          const p = el('p');
          const b = el('b', null, `${l.title}: `);
          p.append(b, tr('$1% used$2$3', Math.round(l.percent), l.resetsAt ? tr(', resets $1', clock(l.resetsAt)) : '', PACE[l.pace] ? `. ${PACE[l.pace]}` : ''));
          more.append(p);
        }
        if (state.budget) {
          const p = el('p');
          p.append(el('b', null, tr('Daily budget: ')), tr('$1 of $2 tokens. $3', short(state.budget.spent), short(state.budget.budget), PACE[state.budget.status] || ''));
          more.append(p);
        }
        if (state.today) {
          const p = el('p');
          p.append(el('b', null, tr('Tokens today: ')), tr('$1 on this site, $2 across all your AI chats', short(state.today.site), short(state.today.all)));
          more.append(p);
        }
        if (chatTotal > 0 && state.context) {
          const p = el('p');
          p.append(el('b', null, tr('This chat: ')), tr('$1 tokens on the page, about $2% of a $3-token conversation', short(chatTotal), Math.max(1, Math.round((chatTotal / state.context) * 100)), short(state.context)));
          more.append(p);
        }
        if (state.peak) {
          const p = el('p');
          p.append(el('b', null, tr('Claude peak hours: ')), state.peak.active ? tr('now, until $1', clock(state.peak.end)) : state.peak.next ? tr('next from $1', new Date(state.peak.next).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : 'none scheduled');
          more.append(p);
        }
        if (state.reading === 0) more.append(el('p', null, tr('TokenPulse cannot find messages on this page layout yet.')));
        kids.push(more);
      }
      box.replaceChildren(...kids);
    }

    // The limit most worth a look: one that ran out, then one ahead of pace, then the fullest.
    function urgent(list) {
      const rank = { done: 4, ahead: 3, ontrack: 2, behind: 1, unknown: 0 };
      return [...(list || [])].filter((l) => l.percent != null).sort((a, b) => (rank[b.pace] || 0) - (rank[a.pace] || 0) || b.percent - a.percent)[0] || null;
    }

    // ---------- the bar in the message box and the section in the left panel ----------

    const DOCK_CSS = `
      :host { all: initial; display: block; font: inherit; color: inherit; }
      .w { font: inherit; font-size: 12px; line-height: 16px; color: currentColor;
           --muted: color-mix(in srgb, currentColor 58%, transparent); --track: color-mix(in srgb, currentColor 13%, transparent);
           --hover: color-mix(in srgb, currentColor 8%, transparent); }
      .w[data-theme="light"] { --ok: #157A57; --warn: #9A6500; --danger: #C2362F; --accent: #3B6FE0; }
      .w[data-theme="dark"] { --ok: #3ED6A0; --warn: #F0B23E; --danger: #F0706A; --accent: #6FA0FF; }
      .num { font-variant-numeric: tabular-nums; }
      .muted { color: var(--muted); }
      .pct.ok { color: var(--accent); } .pct.warn { color: var(--warn); } .pct.danger { color: var(--danger); }
      .pace.ahead, .peak { color: var(--warn); } .pace.done { color: var(--danger); } .pace.ontrack, .pace.behind { color: var(--ok); }
      .track { position: relative; display: block; height: 3px; border-radius: 2px; background: var(--track); }
      .fill { position: absolute; inset: 0 auto 0 0; border-radius: 2px; background: var(--accent); }
      .fill.warn { background: var(--warn); } .fill.danger { background: var(--danger); }
      .tick { position: absolute; top: -2px; width: 1.5px; height: 7px; border-radius: 1px; background: currentColor; opacity: .55; transform: translateX(-50%); }
      button { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; color: var(--muted); border-radius: 6px; }
      button:hover { color: currentColor; background: var(--hover); }
      button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      svg.mark { width: 18px; height: 12px; display: block; }

      /* The bar in the message box: one quiet line. */
      .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 20px; padding: 8px 2px 2px; white-space: nowrap; }
      .grp { display: inline-flex; align-items: center; gap: 8px; }
      .bar .track { width: 44px; }
.bar:empty { display: none; }
      .bar .later { display: none; }
      .bar:hover .later, .bar:focus-within .later { display: inline; }

      /* The section in the left panel. */
      .side { padding: 4px 0 8px; }
      .shead { display: flex; align-items: center; gap: 2px; height: 30px; }
      .shead .t { flex: 1; justify-content: flex-start; gap: 6px; height: 28px; padding: 0 10px; color: var(--muted); }
      .shead .t:hover { background: var(--hover); }
      .chev { opacity: 0; transition: opacity 120ms cubic-bezier(0.22, 1, 0.36, 1), transform 160ms cubic-bezier(0.22, 1, 0.36, 1); transform: rotate(90deg); }
      .shead .t:hover .chev, .shead .t:focus-visible .chev, .folded .chev { opacity: 1; }
      .folded .chev { transform: none; }
      .icon { width: 28px; height: 28px; }
      .rows { display: grid; gap: 10px; padding: 6px 10px 2px; }
      .rh { display: flex; align-items: baseline; gap: 8px; margin-bottom: 5px; }
      .rh .n { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .note { margin-top: 4px; font-size: 11.5px; }
      .today { padding: 8px 10px 0; }
      .quick { display: grid; gap: 10px; margin: 4px 10px 8px; padding: 10px; border-radius: 10px; background: var(--hover); }
      .qlabel { font-size: 11.5px; margin-bottom: 5px; }
      .seg { display: flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--track); }
      .seg button { flex: 1 1 0; min-width: max-content; box-sizing: border-box; min-height: 26px; padding: 4px 10px; font-size: 12px; line-height: 1.2;
                    white-space: nowrap; text-align: center; color: var(--muted); border-radius: 6px; }
      .seg button.on { background: var(--chip-on, color-mix(in srgb, currentColor 16%, transparent)); color: currentColor; font-weight: 500; }
      .qg { min-width: 0; }
      .qg .seg { overflow-x: auto; scrollbar-width: none; }
      .qall { justify-content: flex-start; font-size: 12px; padding: 2px 0; }
      .qall:hover { background: none; text-decoration: underline; }
      .topbox { display: grid; justify-items: center; gap: 6px; }
      .chip { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; padding: 5px 12px 5px 10px; border-radius: 999px; color: currentColor;
              background: color-mix(in srgb, currentColor 7%, var(--chip-bg, transparent)); box-shadow: 0 0 0 1px var(--track); }
      .chip:hover { background: color-mix(in srgb, currentColor 11%, var(--chip-bg, transparent)); }
      .warn > .chip, .topbox.warn .chip { box-shadow: 0 0 0 1px color-mix(in srgb, var(--warn) 70%, transparent); }
      .topbox.danger .chip { box-shadow: 0 0 0 1px color-mix(in srgb, var(--danger) 75%, transparent); }
      .chip .big { font-weight: 600; }
      .chip .sep { width: 1px; height: 10px; background: var(--track); margin: 0 4px; }
      .flag { padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 500; }
      .flag.warn { color: var(--warn); background: color-mix(in srgb, var(--warn) 15%, transparent); }
      .flag.danger { color: var(--danger); background: color-mix(in srgb, var(--danger) 15%, transparent); }
      .card { width: min(520px, 90vw); max-height: calc(100vh - 64px); overflow-y: auto; overscroll-behavior: contain; box-sizing: border-box; padding: 14px 16px; border-radius: 14px; display: grid; gap: 14px;
              background: var(--chip-bg, Canvas); box-shadow: 0 0 0 1px var(--track), 0 16px 40px -16px rgba(0, 0, 0, .55); }
      .sec .h { font-weight: 600; margin-bottom: 6px; }
      .kv { display: flex; justify-content: space-between; gap: 16px; padding: 3px 0; }
      .kv + .kv { border-top: 1px solid var(--hover); }
      p.warn { margin: 0; padding: 8px 10px; border-radius: 8px; line-height: 1.45; }
      p.warn.warn { color: var(--warn); background: color-mix(in srgb, var(--warn) 12%, transparent); }
      p.warn.danger { color: var(--danger); background: color-mix(in srgb, var(--danger) 12%, transparent); }
      .fine { margin: 0; font-size: 11.5px; line-height: 1.45; }
      .kv.total { font-weight: 600; }
      .acts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
      .acts + .acts { margin-top: 8px; }
      .fine + .acts { margin-top: 8px; }
      .switch { display: grid; gap: 8px; }
      .switch .acts + .acts { margin-top: 0; }
      .task, .own { font: inherit; font-size: 12px; color: currentColor; background: var(--chip-bg, transparent); border: 0; border-radius: 8px; box-shadow: 0 0 0 1px var(--track); height: 28px; padding: 0 8px; }
      .own { width: 100%; box-sizing: border-box; }
      .task:focus-visible, .own:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .act.primary { color: var(--accent); box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 60%, transparent); }
      .bar .back { color: var(--accent); }
      .acts > .muted { margin-right: 4px; }
      .act { height: 28px; padding: 0 10px; font-size: 12px; color: currentColor; border-radius: 8px; box-shadow: 0 0 0 1px var(--track); }
      .act:hover { background: var(--hover); }
      .tnote { margin: 0; font-size: 11.5px; color: var(--accent); }
      @media (prefers-reduced-motion: reduce) { .chev { transition: none; } }
    `;
    const docks = { bar: null, side: null };
    const outside = new WeakMap(); // message box -> the bar sits below it rather than inside

    function dockHost(tag) {
      const host = document.createElement(tag);
      mine.add(host);
      const r = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = DOCK_CSS;
      const wrap = el('div', 'w');
      r.append(style, wrap);
      return { host, wrap };
    }

    // Light or dark, from the text colour the site uses where the dock sits.
    function darkAt(node) {
      const c = rgba(getComputedStyle(node).color);
      return c ? lum(c) > 0.4 : false;
    }
    // The colours for a dock: what is really behind it, and a text colour that reads on that. The
    // colour a site sets where the dock sits can be an accent (DeepSeek's composer is purple
    // there), so the text the site uses in `ref` (its message box or menu) is preferred, and a
    // plain ink is used when that does not stand out from the background either.
    function dockLook(host, ref) {
      let bg = null;
      for (let n = host.parentElement; n && !bg; n = n.parentElement) {
        const c = rgba(getComputedStyle(n).backgroundColor);
        if (c && c[3] > 200) bg = c;
      }
      bg ||= rgba(getComputedStyle(document.body).backgroundColor) || [255, 255, 255, 255];
      const dark = lum(bg) < 0.4;
      const grey = (c) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) < 40;
      for (const n of [ref, host.parentElement]) {
        const c = n ? rgba(getComputedStyle(n).color) : null;
        if (c && c[3] > 200 && grey(c) && contrast(c, bg) >= 7) return { dark, ink: `rgb(${c[0]}, ${c[1]}, ${c[2]})` };
      }
      return { dark, ink: dark ? '#ECEAE6' : '#1A1A1A' };
    }

    const left = (t) => {
      const ms = t - Date.now();
      if (!(ms > 0)) return tr('now');
      const m = Math.round(ms / 60000);
      if (m < 60) return tr('$1m', m);
      const h = Math.floor(m / 60);
      if (h < 48) return tr('$1h $2m', h, m % 60);
      return tr('$1d $2h', Math.floor(h / 24), h % 24);
    };
    const shortName = (l) => {
      const t = l.label || '';
      if (/^current session$/i.test(t)) return tr('Session (5h)');
      if (/^weekly, all models$/i.test(t)) return tr('Weekly');
      const m = t.match(/^weekly, (.+)$/i);
      if (m) return tr('$1 weekly', m[1]);
      return tr(t);
    };
    function track(l) {
      const t = el('span', 'track');
      const f = el('span', `fill ${l.level || 'ok'}`);
      f.style.width = `${Math.min(100, Math.max(0, l.percent))}%`;
      t.append(f);
      if (Number.isFinite(l.elapsed)) { const k = el('span', 'tick'); k.style.left = `${Math.min(100, l.elapsed)}%`; t.append(k); }
      t.setAttribute('aria-hidden', 'true');
      return t;
    }
    const openDash = () => send({ type: 'tp:open', what: 'dashboard' });
    // The rounded box around the message input.
    function composerBox() {
      const input = adapter.composerInput?.();
      if (!input) return null;
      const iw = input.getBoundingClientRect().width;
      let node = input.parentElement;
      for (let i = 0; node && node !== document.body && i < 10; i++, node = node.parentElement) {
        const cs = getComputedStyle(node);
        const r = node.getBoundingClientRect();
        const radius = parseFloat(cs.borderTopLeftRadius) || 0;
        const edged = parseFloat(cs.borderTopWidth) > 0 || cs.boxShadow !== 'none' || (rgba(cs.backgroundColor)?.[3] || 0) > 200;
        if (radius >= 10 && edged && r.width >= iw - 4 && r.height < innerHeight * 0.7) return node;
      }
      return null;
    }

    function icon(paths, label) {
      const i = svg('svg', { viewBox: '0 0 24 24', width: '15', height: '15', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
      for (const d of paths) i.append(svg('path', { d }));
      const btn = el('button', 'icon');
      btn.type = 'button';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.append(i);
      return btn;
    }
    const limitTip = (l, name) => `${name}: ${l.count ? tr('$1 left (as of $2)', l.remaining, clock(l.asOf || Date.now())) : tr('$1% used', Math.round(l.percent))}${l.resetsAt ? tr(', resets $1', new Date(l.resetsAt).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : ''}${PACE[l.pace] ? `. ${PACE[l.pace]}` : ''}`;

    // One line: each limit's share and bar, the session's reset time, and a pace word only for the
    // limit that matters most. The weekly reset time appears on hover.
    function barContent() {
      const P = state.pill || {};
      const items = P.items || {};
      const limits = state.limits || [];
      const lead = urgent(limits);
      const wrap = el('div', 'bar');
      if (items.limits !== false) {
        for (const l of limits) {
          const g = el('span', 'grp');
          g.title = limitTip(l, tr(l.count ? l.label : l.title));
          g.append(el('span', 'muted', tr(l.label)), el('span', `pct num ${l.level}`, l.remaining != null ? tr('$1 left', l.remaining) : `${Math.round(l.percent)}%`));
          if (l.percent != null) g.append(track(l));
          if (l.resetsAt && items.resets !== false) g.append(el('span', `muted num${l.label === 'Week' || (l.count && l.remaining > 1) ? ' later' : ''}`, left(l.resetsAt)));
          if (items.pace !== false && l === lead && PACE[l.pace]) g.append(el('span', `pace ${l.pace}`, PACE[l.pace]));
          wrap.append(g);
        }
        if (state.blocked) wrap.append(el('span', 'grp pace done', tr('$1 limit reached$2', tr(state.blocked.label), state.blocked.resetsAt ? tr(' until $1', clock(state.blocked.resetsAt)) : '')));
      }
      if (items.chat !== false && chatTotal > 0 && P.topMeter === false) {
        const share = items.context !== false && state.context ? Math.max(1, Math.round((chatTotal / state.context) * 100)) : null;
        const g = el('span', 'grp');
        if (share !== null) g.title = tr('About $1% of the roughly $2-token conversation length this app works with.', share, short(state.context));
        g.append(el('span', 'muted', tr('This chat')), el('span', `num${share >= 80 ? ' pace ahead' : ''}`, `${short(chatTotal)}${share !== null ? ` (${share}%)` : ''}`));
        wrap.append(g);
      }
      if (items.today !== false && state.today?.all > 0 && !limits.length) {
        const g = el('span', 'grp');
        g.title = tr('Tokens in your AI chats today, counted from the text on the page, across every AI you turned on in TokenPulse.');
        g.append(el('span', 'muted', tr('Tokens today')), el('span', 'num', short(state.today.all)));
        wrap.append(g);
      }
      if (items.peak !== false && state.peak?.active) wrap.append(el('span', 'grp peak', tr('Peak hours until $1', clock(state.peak.end))));
      if (costText && Date.now() < costUntil) wrap.append(el('span', 'grp muted', costText));
      if (returnTo) {
        const b = el('button', 'grp back', tr('Back to $1', SITES[returnTo.provider] || tr('the other AI')));
        b.type = 'button';
        b.title = tr('Take $1\'s last reply back to your $2 chat, unsent', AI_NAME, SITES[returnTo.provider]);
        b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); goBack(); });
        wrap.append(b);
      }
      if (chatTotal > 0 && P.topMeter !== false && adapter.onChat()) {
        const b = el('button', 'grp', tr('Switch AI'));
        b.type = 'button';
        b.title = tr('Send this chat to another AI for a task, such as a second opinion or a check');
        b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); topOpen = true; placeTop(); });
        wrap.append(b);
      }
      if (items.draft !== false && draftN > 0) {
        const g = el('span', 'grp');
        const F = liveFull();
        g.title = F ? tr('Your message, estimated. With it, Claude reads about $1 tokens on the next turn.', full(F.total + draftN)) : tr('Your message, estimated with the o200k tokenizer.');
        g.append(el('span', 'muted', tr('Draft')), el('span', 'num', `${EXACT ? '' : '~'}${short(draftN)}`));
        wrap.append(g);
      }
      return wrap;
    }

    // Quick display options, right in the left panel. Each change is saved like any other setting.
    function quickSettings() {
      const P = state.pill || {};
      const q = el('div', 'quick');
      const choose = (label, value, options, onPick) => {
        const g = el('div', 'qg');
        g.append(el('div', 'qlabel muted', label));
        const seg = el('div', 'seg');
        seg.setAttribute('role', 'radiogroup');
        seg.setAttribute('aria-label', label);
        for (const [v, text] of options) {
          const b = el('button', v === value ? 'on' : null, text);
          b.type = 'button';
          b.setAttribute('role', 'radio');
          b.setAttribute('aria-checked', String(v === value));
          b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onPick(v); });
          seg.append(b);
        }
        g.append(seg);
        return g;
      };
      const apply = (patch) => {
        state.pill = { ...state.pill, ...patch };
        render();
        send({ type: 'tp:prefs', ...patch });
      };
      const where = P.show === false ? 'off' : P.placement === 'floating' ? 'floating' : 'composer';
      if (!QUIET) q.append(
        choose(tr('Limits on the page'), where, [['composer', tr('Message box')], ['floating', tr('Pill')], ['off', tr('Off')]],
          (v) => apply(v === 'off' ? { show: false } : { show: true, placement: v })),
        choose(tr('Tokens at the top of each chat'), P.topMeter === false ? 'off' : 'on', [['on', tr('On')], ['off', tr('Off')]], (v) => apply({ topMeter: v === 'on' })),
      );
      q.append(el('p', 'fine muted', tr('This section and these options stay here whatever you pick.')));
      const all = el('button', 'qall', tr('All settings'));
      all.type = 'button';
      all.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); send({ type: 'tp:open', what: 'settings' }); });
      q.append(all);
      return q;
    }

    // ---------- the token meter at the top of each chat ----------

    let top = null;
    // Exact for ChatGPT, whose tokenizer TokenPulse uses; a close estimate elsewhere.
    const EXACT = provider === 'chatgpt';
    const AI_NAME = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', grok: 'Grok', perplexity: 'Perplexity', deepseek: 'DeepSeek', mistral: 'Le Chat', copilot: 'Copilot', kimi: 'Kimi' }[provider] || 'Replies';
    const full = (n) => Math.round(n).toLocaleString(locale());
    let topOpen = false;
    const ago2 = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? tr('just now') : m < 60 ? tr('$1 min ago', m) : tr('$1 h ago', Math.round(m / 60)); };
    function placeTop(force = false) {
      if (retired) return;
      const P = state?.pill || {};
      const want = state && P.topMeter !== false && adapter.onChat() && (chatTotal > 0 || liveFull()) && !(P.hideOn || []).includes(provider);
      if (!want) { if (top?.host.isConnected) top.host.remove(); return; }
      if (!top) {
        top = dockHost('tokenpulse-top');
        top.host.style.cssText = 'position:fixed;z-index:2147482999;top:10px;left:50%;transform:translateX(-50%);';
      }
      if (!top.host.isConnected) (document.body || document.documentElement).append(top.host);
      // Centre it over the conversation column, which the message box marks.
      const input = adapter.composerInput?.();
      const r = input?.getBoundingClientRect();
      if (r && r.width > 200) top.host.style.left = `${Math.round(r.left + r.width / 2)}px`;
      const { wrap } = top;
      wrap.dataset.theme = (look?.dark ?? darkAt(document.body)) ? 'dark' : 'light';
      wrap.style.setProperty('--chip-bg', `rgb(${(look?.bg || [255, 255, 255]).slice(0, 3).join(' ')})`);
      // Leave the card alone while you are choosing a task or typing one; it redraws every few seconds.
      const active = wrap.getRootNode().activeElement;
      if (!force && active && wrap.contains(active) && (active.tagName === 'INPUT' || active.tagName === 'SELECT')) return;
      wrap.replaceChildren(topContent());
      if (focusOwn) { focusOwn = false; wrap.querySelector('.own')?.focus(); }
    }
    let focusOwn = false;

    // The full count for the open Claude chat, once the service worker has read it.
    const liveFull = () => (fullCtx && fullCtx.chat === chatId() ? fullCtx : null);
    const winLabel = (n) => (n >= 1e6 ? `${n / 1e6}M` : `${Math.round(n / 1000)}K`);
    function money(n, cur) {
      if (!Number.isFinite(n)) return '';
      const code = cur?.code && cur.code !== 'USD' ? cur.code : 'USD';
      const v = code === 'USD' ? n : n * (cur.rate || 1);
      const f = (x, d) => { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: code, minimumFractionDigits: d, maximumFractionDigits: d }).format(x); } catch { return `$${x.toFixed(d)}`; } };
      if (v > 0 && v < 0.01) return `<${f(0.01, 2)}`;
      return v < 100 ? f(v, 2) : f(Math.round(v), 0);
    }
    function note(text, ms = 6000) {
      topNote = text;
      clearTimeout(topNoteTimer);
      topNoteTimer = setTimeout(() => { topNote = ''; placeTop(); }, ms);
      placeTop();
    }

    // ---------- export and hand-off ----------

    // Every message on the page, with line breaks kept. Reading the page costs no usage, so this
    // works even when the account has hit its limit.
    function messagesNow() {
      let list;
      try { list = adapter.messages(); } catch { list = []; }
      return list.map((m) => ({ role: m.role, text: String(adapter.text(m.node, true) || '').trim() })).filter((m) => m.text);
    }
    function transcript() {
      const t = title();
      const out = [`# ${t || tr('$1 chat', AI_NAME)}`, '', tr('Exported from $1 on $2 with TokenPulse.', location.host, new Date().toLocaleString(locale())), ''];
      for (const m of messagesNow()) out.push(`## ${m.role === 'user' ? tr('You') : AI_NAME}`, '', m.text, '');
      return out.join('\n');
    }

    // A hand-off built from the page alone, with no AI call: an instruction for the next AI and the
    // conversation. With a limit (in characters), it keeps the first message, which usually holds
    // the goal, and as many recent messages as fit, and says how many were left out.
    const PASTE_LIMIT = 48000; // about 12,000 tokens, small enough for one message on every site
    // What the next AI is asked to do with the conversation.
    const TASKS = [
      ['continue', N_('Continue the conversation'), (ai) => tr('Read it, reply with a short summary of where we left off and what comes next, then wait for my next message.')],
      ['opinion', N_('Get a second opinion'), (ai) => tr('Answer my last question yourself, independently, then say where you agree or disagree with $1\'s last reply and why.', ai)],
      ['check', N_('Check the last reply'), (ai) => tr('Check $1\'s last reply for mistakes: wrong facts or numbers, broken code, missing steps. List each problem with its fix, then give a corrected version if anything needs changing.', ai)],
      ['improve', N_('Improve the last reply'), (ai) => tr('Rewrite $1\'s last reply to be clearer, more accurate and more complete, keeping what is already good. Give me only the improved version.', ai)],
      ['research', N_('Research it on the web'), () => tr('Search the web for current, sourced information on my last question and answer it with links to your sources.')],
      ['custom', N_('Your own task'), null],
    ];
    let task = 'continue', customTask = '';
    const taskLabel = (id) => tr((TASKS.find((t) => t[0] === id) || TASKS[0])[1]);
    function handoffText(limit = 0, taskId = 'continue', custom = '') {
      const msgs = messagesNow();
      const t = title();
      let parts = msgs.map((m) => `**${m.role === 'user' ? tr('Me') : AI_NAME}:**\n${m.text}`);
      let left = 0;
      if (limit && parts.join('\n\n').length > limit) {
        const cut = (x, n) => (x.length > n ? tr('$1\n[cut to fit]', x.slice(0, n)) : x);
        const first = cut(parts[0], Math.floor(limit / 3));
        const tail = [];
        let size = first.length;
        for (let i = parts.length - 1; i > 0; i--) {
          const room = limit - size - 200;
          let piece = parts[i];
          if (piece.length + 2 > room) {
            // Too long for what is left: keep its start if there is real room for it, then stop.
            if (room < 2000 && tail.length) break;
            piece = cut(piece, room);
            tail.unshift(piece);
            break;
          }
          tail.unshift(piece);
          size += piece.length + 2;
        }
        left = parts.length - 1 - tail.length;
        parts = [first, ...(left ? [trn(left, '_[1 message in the middle left out to fit]_', '_[$1 messages in the middle left out to fit]_')] : []), ...tail];
      }
      const tk = TASKS.find((x) => x[0] === taskId) || TASKS[0];
      const ask = tk[0] === 'custom' ? (custom.trim() || TASKS[0][2](AI_NAME)) : tk[2](AI_NAME);
      const why = tk[0] === 'continue' ? tr('so I can keep working on it') : tr('for context');
      const head = tr('I\'m bringing over a conversation from $1$2 $3.$4 $5', AI_NAME, t ? ` ("${t}")` : '', why, left ? tr(' It was too long to paste whole, so this has my first message and the most recent ones.') : '', ask);
      return { text: tr('$1\n\n--- Conversation from $2, $3 ---\n\n$4\n\n--- End of conversation ---\n', head, AI_NAME, new Date().toLocaleDateString(locale()), parts.join('\n\n')), n: msgs.length, left };
    }

    const safeName = (suffix) => `${(title() || tr('$1 chat', AI_NAME)).replace(/[^\p{L}\p{N} _.-]+/gu, '').trim().slice(0, 60) || 'chat'}${suffix}.md`;
    function copy(text, done) {
      navigator.clipboard.writeText(text).then(() => note(done), () => note(tr('Could not copy. Click the page first, then try again.')));
    }
    function saveFile(text, name, done) {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = name; a.rel = 'noopener';
      top.wrap.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      note(done);
    }

    // Types into the site's message box without sending. Only into an empty box.
    // Kimi's message box (Lexical) ignores typed-in text from scripts but takes a paste.
    const lexical = (i) => i.getAttribute?.('data-lexical-editor') === 'true';
    function pasteInto(i, text) {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      i.dispatchEvent(ev);
      return ev.defaultPrevented;
    }
    function insertInto(i, text) {
      i.focus();
      if (lexical(i)) { getSelection()?.selectAllChildren(i); return pasteInto(i, text); }
      if (i.tagName === 'TEXTAREA') {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(i, text);
        i.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      }
      getSelection()?.selectAllChildren(i);
      return document.execCommand('insertText', false, text);
    }
    const HANDOFF = N_('Write a hand-off note so I can continue this in a new chat. Include the goal, the decisions made so far, where things stand now, open questions, next steps, and any code, names or numbers I will need. Keep it short and self-contained.');
    function askHandoff() {
      const i = adapter.composerInput?.();
      if (!i) { note(tr('Could not find the message box.')); return; }
      if (composerText()) { note(tr('Your message box has text in it. Clear it first.')); return; }
      note(insertInto(i, tr(HANDOFF)) ? tr('Added to your message box. Send it, then use "New chat from last reply".') : tr('Could not type into the message box.'));
    }
    // A hand-off waiting for this tab, from another AI: fill the message box once it appears.
    function prefill(text, tries = 0, append = false) {
      const i = adapter.composerInput?.();
      if (!i) { if (tries < 40) setTimeout(() => prefill(text, tries + 1, append), 500); return; }
      if (!composerText()) { insertInto(i, text); return; }
      if (!append) return;
      // Add to the end of what is already typed.
      i.focus();
      if (i.tagName === 'TEXTAREA') {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(i, `${i.value}\n\n${text}`);
        i.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        const sel = getSelection();
        sel?.selectAllChildren(i);
        sel?.collapseToEnd();
        if (lexical(i)) pasteInto(i, `\n\n${text}`);
        else document.execCommand('insertText', false, `\n\n${text}`);
      }
    }

    const SITES = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', grok: 'Grok', perplexity: 'Perplexity', deepseek: 'DeepSeek', mistral: 'Le Chat', copilot: 'Copilot', kimi: 'Kimi', cursor: 'Cursor' };
    const NEW_CHAT = {
      claude: 'https://claude.ai/new', chatgpt: 'https://chatgpt.com/', gemini: 'https://gemini.google.com/app', grok: 'https://grok.com/',
      perplexity: 'https://www.perplexity.ai/', deepseek: 'https://chat.deepseek.com/', mistral: 'https://chat.mistral.ai/chat', copilot: 'https://copilot.microsoft.com/',
      kimi: 'https://www.kimi.ai/',
    };
    // Set when this chat was opened from another AI: where "Back to" returns, and what was asked.
    let returnTo = null; // { provider, task }
    function lastReplyHandoff() {
      const last = [...messagesNow()].reverse().find((m) => m.role !== 'user');
      if (!last) { note(tr('No $1 reply to carry over yet.', AI_NAME)); return; }
      navigator.clipboard.writeText(tr('Continuing from an earlier chat. Here is where we left off:\n\n$1', last.text)).then(() => {
        window.open(NEW_CHAT[provider] || `${location.origin}/`, '_blank', 'noopener');
        note(tr('Copied. Paste it into the new chat that just opened.'));
      }, () => note(tr('Could not copy. Click the page first, then try again.')));
    }
    // Opens a new chat on another AI with this conversation already in its message box.
    function moveTo(to) {
      if (task === 'custom' && !customTask.trim()) { note(tr('Type the task first, then pick an AI.')); return; }
      if (to === 'cursor') { moveToCursor(); return; }
      const h = handoffText(PASTE_LIMIT, task, customTask);
      if (!h.n) { note(tr('No messages on this page to move yet.')); return; }
      const name = SITES[to];
      const trimmed = h.left ? trn(h.left, ', with 1 older message left out to fit', ', with $1 older messages left out to fit') : '';
      navigator.clipboard.writeText(h.text).catch(() => {});
      send({ type: 'tp:transfer', to, text: h.text, task: task === 'custom' ? customTask.trim().slice(0, 120) : taskLabel(task).toLowerCase() }).then((r) => {
        if (r?.ok) note(tr('Opened $1 with this chat in its message box$2. Check it, then send. It is on your clipboard too.', name, trimmed));
        else {
          window.open(NEW_CHAT[to], '_blank', 'noopener');
          note(tr('Copied$1. TokenPulse is not turned on for $2, so paste it there with Ctrl+V.', trimmed, name));
        }
      });
    }
    // Cursor takes a prompt through a link that opens the app with it filled in, unsent. The link
    // holds at most 10,000 characters once encoded, so a long chat is shortened to fit, and the
    // whole hand-off goes on the clipboard as well.
    const CURSOR_NOTICE = N_('cursor.com receives this chat as part of a link, and the link stays in your browser history. Choose Cursor again to go ahead.');
    let cursorOk = false;
    function moveToCursor() {
      const full = handoffText(PASTE_LIMIT, task, customTask);
      if (!full.n) { note(tr('No messages on this page to move yet.')); return; }
      // Unlike the other AIs, Cursor only takes text inside a web link, so say so before using one.
      if (!cursorOk) { cursorOk = true; note(tr(CURSOR_NOTICE), 20000); return; }
      const h = fitForCursor(task, customTask);
      navigator.clipboard.writeText(full.text).catch(() => {});
      send({ type: 'tp:transfer', to: 'cursor', text: h.text, task: task === 'custom' ? customTask.trim().slice(0, 120) : taskLabel(task).toLowerCase() }).then((r) => {
        if (!r?.ok) { note(tr('Could not open Cursor. The chat is on your clipboard, so paste it there with Ctrl+V.')); return; }
        note(h.left ? trn(h.left, 'Opening Cursor with this chat as a prompt, 1 older message left out to fit its link. Check it in Cursor, then send. The whole chat is on your clipboard.', 'Opening Cursor with this chat as a prompt, $1 older messages left out to fit its link. Check it in Cursor, then send. The whole chat is on your clipboard.')
          : tr('Opening Cursor with this chat as a prompt. Check it in Cursor, then send. It is on your clipboard too.'));
      });
    }
    const CURSOR_LINK = 'https://cursor.com/link/prompt?text=';
    function fitForCursor(taskId = 'continue', custom = '') {
      let limit = 9000;
      let h = handoffText(limit, taskId, custom);
      for (let i = 0; i < 14 && CURSOR_LINK.length + encodeURIComponent(h.text).length > 10000; i++) {
        limit = Math.floor(limit * 0.8);
        h = handoffText(limit, taskId, custom);
      }
      if (CURSOR_LINK.length + encodeURIComponent(h.text).length > 10000) h = { ...h, text: h.text.slice(0, 1200) };
      return h;
    }

    // Takes this AI's last reply back to the chat it came from, into the message box, unsent.
    function goBack() {
      if (!returnTo) return;
      const last = [...messagesNow()].reverse().find((m) => m.role !== 'user');
      if (!last) { note(tr('No $1 reply to take back yet.', AI_NAME)); return; }
      const name = SITES[returnTo.provider] || tr('the other AI');
      const text = tr('Here is what $1 said$2:\n\n---\n$3\n---\n\nTake this into account and carry on from where we left off.', AI_NAME, returnTo.task ? tr(' when I asked it to $1', returnTo.task) : '', last.text);
      navigator.clipboard.writeText(text).catch(() => {});
      send({ type: 'tp:return', text }).then((r) => {
        note(r?.ok ? tr('Back in $1, with $2\'s reply in the message box. Check it, then send.', name, AI_NAME) : tr('Copied. Paste it into your $1 chat with Ctrl+V.', name));
      });
    }


    function topContent() {
      const x = EXACT ? '' : '~';
      const c = chatParts || { mine: 0, theirs: chatTotal, messages: 0, replies: 0, reread: 0, biggest: 0, lastReply: 0 };
      const F = liveFull();
      const items = state.pill?.items || {};
      const shown = F ? F.total : chatTotal;
      const at = state.longChatAt;
      let level = at && shown >= at * 2 ? 'danger' : at && shown >= at ? 'warn' : 'ok';
      if (F?.percent >= 90) level = 'danger';
      else if (F?.percent >= 75 && level === 'ok') level = 'warn';
      const ses = state.session;
      const left2 = items.replies !== false ? ses?.repliesLeft : null;
      const box = el('div', `topbox ${level}${topOpen ? ' open' : ''}`);

      const chip = el('button', 'chip');
      chip.type = 'button';
      chip.setAttribute('aria-expanded', String(topOpen));
      chip.title = topOpen ? tr('Hide details') : tr('Show details for this chat and your session');
      chip.append(mark(), el('span', 'big num', `${F || !EXACT ? '~' : ''}${full(shown)}`), el('span', 'muted', F ? tr('tokens Claude reads') : shown === 1 ? tr('token in this chat') : tr('tokens in this chat')));
      if (F?.window) chip.append(el('span', 'sep'), el('span', `num pct ${F.percent >= 90 ? 'danger' : F.percent >= 75 ? 'warn' : 'ok'}`, `${F.percent < 1 ? '<1' : Math.round(F.percent)}%`), el('span', 'muted', tr('of $1', winLabel(F.window))));
      else if (c.reread > 0) chip.append(el('span', 'sep'), el('span', 'muted', tr('re-read')), el('span', 'num', `${x}${full(c.reread)}`));
      if (items.draft !== false && draftN > 0) chip.append(el('span', 'sep'), el('span', 'muted', tr('draft')), el('span', 'num', `+${x}${full(draftN)}`));
      if (ses) chip.append(el('span', 'sep'), el('span', 'muted', tr('Session')), el('span', `num pct ${ses.percent >= 90 ? 'danger' : ses.percent >= 75 ? 'warn' : 'ok'}`, `${Math.round(ses.percent)}%`), ses.resetsAt ? el('span', 'muted num', tr('$1 left', left(ses.resetsAt))) : '');
      if (left2) chip.append(el('span', 'muted num', trn(left2.n, '~1 reply', '~$1 replies')));
      if (level !== 'ok') chip.append(el('span', `flag ${level}`, F?.percent >= 75 ? tr('Context filling up') : level === 'danger' ? tr('Very long chat') : tr('Long chat')));
      chip.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); topOpen = !topOpen; placeTop(); });
      box.append(chip);
      if (!topOpen) return box;

      const card = el('div', 'card');
      const kv = (k, v, tip, cls) => { const row = el('div', `kv${cls ? ` ${cls}` : ''}`); row.append(el('span', 'muted', k), el('span', 'num', v)); if (tip) row.title = tip; return row; };
      const sec = (head, ...kids) => { const s2 = el('div', 'sec'); s2.append(el('div', 'h', head), ...kids.filter(Boolean)); return s2; };
      const t = (n) => `~${full(n)}`;

      if (level !== 'ok') {
        const w = el('p', `warn ${level}`);
        w.textContent = F?.percent >= 75
          ? tr('This chat fills $1% of the $2 context window ($3 tokens). Near the limit, claude.ai summarizes earlier messages on paid plans with code execution on, and details from early in the chat can be lost. A new chat that starts from a hand-off note keeps them.', Math.round(F.percent), F.model || 'model', winLabel(F.window))
          : tr('$1 $2$3 tokens$4. Every reply makes $5 read all of it again, so each message now costs more of your limit than at the start. A new chat that starts from a short hand-off note goes much further.', F ? tr('Claude reads') : tr('This chat is'), x, full(shown), F ? tr(' on every reply') : '', AI_NAME);
        card.append(w);
      }
      if (F) {
        const P2 = F.parts;
        const proj = F.project ? tr('Project$1$2', F.project.name && !state.privacy ? ` "${F.project.name}"` : '', F.project.docs ? trn(F.project.docs, ', 1 file', ', $1 files') : '') : null;
        const rows = [
          kv(tr('Your messages'), t(P2.you)),
          kv(tr('Claude\'s replies'), t(P2.claude)),
          P2.thinking ? kv(tr('Earlier thinking'), t(P2.thinking), tr('$1 keeps the thinking from earlier replies in context.', F.model || tr('This model'))) : null,
          F.toolCalls || P2.tools ? kv(tr('Tool calls and results ($1)', F.toolCalls), t(P2.tools), tr('Web searches, file reads, connectors and code runs, with what they returned.')) : null,
          F.attachments ? kv(tr('Pasted text and files ($1)', F.attachments), t(P2.attachments)) : null,
          F.images ? kv(tr('Images ($1)', F.images), t(P2.images), tr('Sized the way Claude\'s vision docs describe: about one token per 28 by 28 pixels, after resizing.')) : null,
          proj ? kv(proj, t(P2.project), tr('Project instructions and knowledge files go with every message in the project.')) : null,
          kv(tr('Each turn reads'), t(F.total), null, 'total'),
          draftN > 0 && items.draft !== false ? kv(tr('Next turn with your draft'), t(F.total + draftN)) : null,
          F.window ? kv(tr('Context window'), tr('$1% of $2$3', F.percent < 1 ? '<1' : Math.round(F.percent), winLabel(F.window), F.model ? ` (${F.model})` : ''), tr('claude.ai\'s context window for this model, from support.claude.com.')) : F.model ? kv(tr('Model'), F.model) : null,
          F.showCost && F.api ? kv(tr('Next turn at API prices'), tr('$1, $2 if cached', money(F.api.fresh, F.currency), money(F.api.cached, F.currency)), tr('The whole context as input at the API list price for $1$2. Your plan does not charge this.', F.model || 'this model', F.api.custom ? tr(' (your own price)') : '')) : null,
        ];
        card.append(sec(tr('What Claude reads each turn'), ...rows,
          F.uncountedFiles ? el('p', 'fine muted', trn(F.uncountedFiles, '1 uploaded file is not counted, because claude.ai does not show its text.', '$1 uploaded files are not counted, because claude.ai does not show their text.')) : null));
      }
      card.append(sec(F ? tr('On the page') : tr('This chat'),
        kv(tr('Total on the page'), `${x}${full(chatTotal)}`),
        kv(tr('You'), `${x}${full(c.mine)}`),
        kv(AI_NAME, `${x}${full(c.theirs)}`),
        kv(tr('Messages'), trn(c.replies, '$2 (1 reply)', '$2 ($1 replies)', c.messages)),
        c.biggest ? kv(tr('Biggest message'), `${x}${full(c.biggest)}`) : null,
        c.lastReply ? kv(tr('Last reply'), `${x}${full(c.lastReply)}`) : null,
        kv(tr('Re-read so far'), `${x}${full(c.reread)}`, tr('Each reply makes $1 read the whole conversation before it again. This adds up the conversation\'s length at every reply.', AI_NAME)),
        F ? null : kv(tr('Next reply re-reads'), `${x}${full(chatTotal + (items.draft !== false ? draftN : 0))}`)));
      if (ses) {
        const rows = [kv(tr('Used'), `${Math.round(ses.percent)}%`)];
        if (ses.resetsAt) rows.push(kv(tr('Resets'), `${clock(ses.resetsAt)} (${left(ses.resetsAt)})`));
        if (left2) rows.push(kv(tr('Replies left'), tr('about $1', left2.n), tr('If your next replies cost what your last $1 measured replies this session did: about $2% of the session each.', left2.from, left2.avg)));
        if (Number.isFinite(ses.ratePerHour) && ses.ratePerHour > 0) rows.push(kv(tr('Recent pace'), tr('$1% an hour', Math.round(ses.ratePerHour * 10) / 10)));
        rows.push(kv(tr('Forecast'), ses.fullAt ? tr('full around $1, before it resets', clock(ses.fullAt)) : Number.isFinite(ses.ratePerHour) ? tr('lasts until it resets') : tr('needs a few more readings')));
        if (ses.lastReply) rows.push(kv(tr('Last measured reply'), tr('$1% of the session, $2', Math.round(ses.lastReply.session * 10) / 10, ago2(ses.lastReply.at))));
        if (ses.tokens > 0) rows.push(kv(tr('Claude chats this session'), tr('~$1 tokens', full(ses.tokens)), tr('Counted on the page since about $1, across your Claude chats.', clock(ses.since))));
        card.append(sec(tr('Claude session (5 hours)'), ...rows));
      }
      if (state.today?.all > 0) card.append(sec(tr('Today'), kv(tr('All your AI chats'), tr('$1 tokens', full(state.today.all)))));

      // Out of usage on this account: everything left here works from the page alone.
      const out = ses?.percent >= 100 || !!state.blocked;
      const acts = el('div', 'acts');
      const act = (label, fn, tip) => { const b = el('button', 'act', label); b.type = 'button'; if (tip) b.title = tip; b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); fn(); }); return b; };
      acts.append(...[
        act(tr('Copy as Markdown'), () => copy(transcript(), tr('Copied this chat as Markdown.')), tr('The messages on the page, with headings for you and the AI. Uses none of your limit.')),
        act(tr('Download .md'), () => saveFile(transcript(), safeName(''), tr('Downloaded as Markdown.')), tr('Uses none of your limit, so it works after you run out.')),
        act(tr('Download hand-off file'), () => saveFile(handoffText().text, safeName(' hand-off'), tr('Downloaded. Attach it to a new chat on any AI or account.')), tr('The whole chat with a note asking the next AI to pick up where you left off. Built on this page, so it works even when this account is out of usage.')),
        out ? null : act(tr('Ask for a hand-off note'), askHandoff, tr('Puts a request for a short summary in your message box. Sending it uses your limit.')),
        act(tr('New chat from last reply'), lastReplyHandoff, tr('Copies the last reply and opens a new chat, so a long conversation can carry on from a short note.'))].filter(Boolean));
      const moves = el('div', 'switch');
      const pick = document.createElement('select');
      pick.className = 'task';
      pick.setAttribute('aria-label', tr('What the next AI should do'));
      for (const [id, label] of TASKS) { const o = document.createElement('option'); o.value = id; o.textContent = tr(label); o.selected = id === task; pick.append(o); }
      pick.addEventListener('click', (e) => e.stopPropagation());
      pick.addEventListener('change', () => { task = pick.value; focusOwn = task === 'custom'; placeTop(true); });
      const row = el('div', 'acts');
      row.append(el('span', 'muted', tr('Ask')), pick);
      moves.append(row);
      if (task === 'custom') {
        const inp = document.createElement('input');
        inp.className = 'own';
        inp.type = 'text';
        inp.maxLength = 300;
        inp.placeholder = tr('For example: turn this into a one-page brief');
        inp.value = customTask;
        inp.setAttribute('aria-label', tr('Your task for the next AI'));
        for (const ev of ['click', 'keydown', 'keyup', 'keypress']) inp.addEventListener(ev, (e) => e.stopPropagation());
        inp.addEventListener('input', () => { customTask = inp.value; });
        moves.append(inp);
      }
      const to = el('div', 'acts');
      to.append(el('span', 'muted', tr('Send to')));
      for (const [id, name] of Object.entries(SITES)) if (id !== provider) to.append(act(name, () => moveTo(id), id === 'cursor' ? tr('Opens the Cursor app with this conversation and the task as a prompt, ready to send. Long chats are shortened to fit.') : tr('Opens a new $1 chat with this conversation and the task in its message box, ready to send. Long chats are shortened to the first message and the latest ones.', name)));
      moves.append(to);
      if (returnTo) {
        const back = act(tr('Back to $1 with this reply', SITES[returnTo.provider] || tr('the other AI')), goBack, tr('Puts $1\'s last reply in your $2 chat\'s message box, unsent.', AI_NAME, SITES[returnTo.provider]));
        back.classList.add('primary');
        card.append(sec(tr('Opened from $1', SITES[returnTo.provider] || tr('another AI')), back));
      }
      card.append(sec(tr('Switch AI for a task'), moves));
      card.append(sec(tr('Take it with you'),
        out ? el('p', 'fine muted', tr('You are out of usage on this account. These work from the page alone, so you can carry on with another account or AI.')) : null,
        acts, topNote ? el('p', 'tnote', topNote) : null));

      card.append(el('p', 'fine muted', F
        ? tr('~ means estimated with OpenAI\'s o200k tokenizer, since Claude\'s is not public. The count comes from claude.ai\'s own copy of this chat, read with your sign-in and dropped after counting. Claude\'s system prompt and tool definitions are not visible, so the real number is somewhat higher. Session figures come from claude.ai itself.')
        : EXACT
          ? tr('Counted with the tokenizer ChatGPT uses, from the text on the page. Files, images, web results and hidden reasoning are not on the page, so they are not counted.')
          : tr('~ means estimated with OpenAI\'s o200k tokenizer, since $1\'s is not public. Files, images, web results and hidden reasoning are not on the page, so they are not counted.$2', AI_NAME, ses ? tr(' Session figures come from claude.ai itself.') : '')));
      box.append(card);
      return box;
    }

    // A heading that folds the section, then one compact row per limit.
    function sideContent() {
      const list = state.all?.length ? state.all : (state.limits || []).map((l) => ({ ...l, label: l.title }));
      const collapsed = state.pill?.sideCollapsed === true;
      const wrap = el('div', `side${collapsed ? ' folded' : ''}`);
      const head = el('div', 'shead');
      const t = el('button', 't');
      t.type = 'button';
      t.setAttribute('aria-expanded', String(!collapsed));
      t.title = collapsed ? tr('Show TokenPulse usage') : tr('Fold TokenPulse usage');
      const chev = svg('svg', { viewBox: '0 0 24 24', width: '12', height: '12', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'chev' });
      chev.append(svg('path', { d: 'm9 6 6 6-6 6' }));
      t.append(mark(), tr('TokenPulse usage'), chev);
      t.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        state.pill = { ...state.pill, sideCollapsed: !collapsed };
        render();
        send({ type: 'tp:side-collapse', collapsed: !collapsed });
      });
      const dash = icon(['M4 19V5', 'M4 19h16', 'M8 15l4-5 3 3 5-6'], tr('Open the TokenPulse dashboard'));
      dash.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openDash(); });
      const gear = icon(['M4 7h10M18 7h2M4 17h4M12 17h8', 'M16 5a2 2 0 1 1 0 4a2 2 0 1 1 0-4z', 'M10 15a2 2 0 1 1 0 4a2 2 0 1 1 0-4z'], tr('TokenPulse display options'));
      gear.setAttribute('aria-expanded', String(quickOpen));
      gear.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); quickOpen = !quickOpen; render(); });
      head.append(t, dash, gear);
      wrap.append(head);
      if (quickOpen) wrap.append(quickSettings());
      if (collapsed) return wrap;

      const rows = el('div', 'rows');
      if (!list.length && !state.blocked) rows.append(el('div', 'note muted', tr('$1 isn\'t reporting any usage limits right now.', AI_NAME)));
      for (const l of list) {
        const row = el('div', 'row');
        const name = shortName(l);
        row.title = limitTip(l, name);
        const rh = el('div', 'rh');
        rh.append(el('span', 'n', name), el('span', `pct num ${l.level}`, l.count ? tr('$1 left', l.remaining) : `${Math.round(l.percent)}%`), el('span', 'muted num', l.resetsAt ? left(l.resetsAt) : ''));
        row.append(rh);
        if (l.percent != null) row.append(track(l));
        // Only a pace that needs attention gets words; the tick on the bar shows the rest.
        if (l.pace === 'ahead' || l.pace === 'done') row.append(el('div', `note pace ${l.pace}`, PACE[l.pace]));
        rows.append(row);
      }
      if (state.blocked) rows.append(el('div', 'note pace done', tr('$1 limit reached$2', tr(state.blocked.label), state.blocked.resetsAt ? tr(' until $1', clock(state.blocked.resetsAt)) : '')));
      if (state.peak?.active) rows.append(el('div', 'note peak', tr('Claude peak hours until $1', clock(state.peak.end))));
      const asOf = list.find((l) => l.count)?.asOf;
      if (asOf) rows.append(el('div', 'note muted', tr('Uses left, as of $1. ChatGPT updates these when a page loads.', clock(asOf))));
      wrap.append(rows);
      if (state.today?.all > 0) {
        const tt = el('div', 'today muted num', tr('$1 tokens today', short(state.today.all)));
        tt.title = tr('Tokens in your AI chats today, counted from the text on the page, across every AI you turned on in TokenPulse.');
        wrap.append(tt);
      }
      return wrap;
    }

    // The message box goes missing for a moment when a page loads or Claude rebuilds it. The bar's
    // place is held for a while before the floating pill stands in for it.
    function holding(off, docked) {
      if (off || docked || state?.pill?.placement === 'floating') { missingSince = 0; return false; }
      if (!missingSince) missingSince = Date.now();
      return Date.now() - missingSince < HOLD_MS;
    }
    let drawn = ''; // what the last render showed: docked or not, held or not
    // Whether the limits are on screen, in the message box or in the floating pill.
    const showing = () => !!docks.bar?.host.isConnected || (!!state && !dismissed && box.isConnected && !box.classList.contains('hide'));
    // Draws or removes both docks. Returns true when the bar sits in the message box.
    function drawDocks(off) {
      const P = state.pill || {};
      let docked = false;
      // Bar in the message box
      const box2 = !off && P.placement !== 'floating' ? composerBox() : null;
      if (box2) {
        if (!docks.bar) docks.bar = dockHost('tokenpulse-bar');
        const { host, wrap } = docks.bar;
        // A pill-shaped box (ChatGPT) gets the bar just below it; a taller box (Claude) holds it inside.
        // The choice is kept per box, so a box that grows while you type never makes the bar jump.
        let inline = outside.get(box2);
        if (inline === undefined) {
          const cs = getComputedStyle(box2);
          const own = host.parentElement === box2 ? host.getBoundingClientRect().height : 0;
          const h0 = box2.getBoundingClientRect().height - own;
          const radius = parseFloat(cs.borderTopLeftRadius) || 0;
          inline = provider === 'chatgpt' || provider === 'deepseek' || radius >= h0 * 0.35 || (cs.display.includes('flex') && !cs.flexDirection.startsWith('column') && h0 < 80);
          // Below the box only works where the box's parent stacks things; in a row it would sit beside it.
          const ps = box2.parentElement ? getComputedStyle(box2.parentElement) : null;
          if (inline && ps && ps.display.includes('flex') && !ps.flexDirection.startsWith('column')) inline = false;
          outside.set(box2, inline);
        }
        const placed = inline ? host.previousElementSibling === box2 : host.parentElement === box2 && host === box2.lastElementChild;
        if (!placed) {
          host.style.cssText = inline
            ? 'display:block;width:100%;box-sizing:border-box;padding:0 14px;'
            : 'display:block;width:100%;flex-basis:100%;grid-column:1/-1;order:999;box-sizing:border-box;';
          if (inline) box2.after(host); else box2.append(host);
        }
        // Inside the box: start where the typed text starts, not at the box's edge.
        if (!inline) {
          const ir = adapter.composerInput?.()?.getBoundingClientRect(), br = box2.getBoundingClientRect();
          const pad = parseFloat(getComputedStyle(box2).paddingLeft) || 0;
          const inset = ir ? Math.max(0, Math.min(40, Math.round(ir.left - br.left - pad))) : 0;
          const pl = `${inset}px`;
          if (host.style.paddingLeft !== pl) { host.style.paddingLeft = pl; host.style.paddingRight = pl; host.style.paddingBottom = inset ? '4px' : ''; }
        }
        // Below the box: line up with it, whatever width the column around it has.
        if (inline && host.parentElement) {
          const br = box2.getBoundingClientRect(), pr = host.parentElement.getBoundingClientRect();
          const pad = parseFloat(getComputedStyle(host.parentElement).paddingLeft) || 0;
          const w = `${Math.round(br.width)}px`, ml = `${Math.max(0, Math.round(br.left - pr.left - pad))}px`;
          if (host.style.width !== w) host.style.width = w;
          if (host.style.marginLeft !== ml) { host.style.marginLeft = ml; host.style.alignSelf = 'flex-start'; }
        }
        const bl = dockLook(host, adapter.composerInput?.());
        wrap.dataset.theme = bl.dark ? 'dark' : 'light';
        wrap.style.color = bl.ink;
        wrap.replaceChildren(barContent());
        docked = true;
      } else if (docks.bar?.host.isConnected) docks.bar.host.remove();
      // Section in the left panel
      // The left-panel section stays whatever "Show limits" is set to: it holds the controls to change it.
      const anchor = P.sidebar !== false ? adapter.navAnchor?.() : null;
      const hasData = true;
      if (anchor && hasData) {
        if (!docks.side) docks.side = dockHost('tokenpulse-side');
        const { host, wrap } = docks.side;
        if (anchor.before ? host.nextElementSibling !== anchor.before : host.previousElementSibling !== anchor.after) {
          host.style.cssText = 'display:block;';
          if (anchor.before) anchor.before.before(host); else anchor.after.after(host);
        }
        const sl = dockLook(host, anchor.nav.querySelector('a[href]'));
        wrap.dataset.theme = sl.dark ? 'dark' : 'light';
        wrap.style.color = sl.ink;
        wrap.replaceChildren(sideContent());
      } else if (docks.side?.host.isConnected) docks.side.host.remove();
      placeTop();
      return docked;
    }

    // Sites rebuild their composer and menus as you move around; put the docks back when they do.
    const settle = (off) => {
      const docked = drawDocks(off);
      const held = holding(off, docked);
      if (drawn !== `${docked}|${held}`) render(); else pluginBar(held || showing());
    };
    // As soon as the message box is back, not at the next check.
    let redock = null;
    onRedraw = () => {
      if (redock || !box || !state || docks.bar?.host.isConnected) return;
      const P = state.pill || {};
      if (P.placement === 'floating' || QUIET || P.show === false || (P.hideOn || []).includes(provider)) return;
      redock = setTimeout(() => { redock = null; if (!retired && alive() && !docks.bar?.host.isConnected && adapter.composerInput?.()) settle(false); }, 60);
    };
    every(() => {
      if (retired) return;
      if (!alive()) { retire(); return; }
      sweep();
      if (!box || !state) return;
      const P = state.pill || {};
      const off = QUIET || P.show === false || (P.hideOn || []).includes(provider);
      const barGone = P.placement !== 'floating' && !off && !docks.bar?.host.isConnected;
      const sideGone = P.sidebar !== false && !docks.side?.host.isConnected;
      if (!barGone && !sideGone) { pluginBar(showing()); placeTop(); return; }
      settle(off);
    }, 1500);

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
      if (next.lang && next.lang !== langWant) loadStrings(next.lang, () => { render(); placeTop(true); });
      render();
    }

    function setFull(data) {
      const before = fullCtx ? `${fullCtx.chat}|${fullCtx.total}|${fullCtx.at}` : '';
      fullCtx = data && Number.isFinite(data.total) ? data : null;
      if ((fullCtx ? `${fullCtx.chat}|${fullCtx.total}|${fullCtx.at}` : '') !== before && state) render();
    }
    function setDraft(n) {
      const next = Number.isFinite(n) && n > 0 ? n : 0;
      if (next === draftN) return;
      draftN = next;
      if (state) render();
    }
    const wants = (item) => state?.pill?.items?.[item];

    function chatTokens(n, parts) {
      chatTotal = n;
      chatParts = parts || null;
      render();
    }

    function replyCost(session, weekly) {
      if (!box || !state || state.pill?.items?.lastReply === false) return;
      const r = (x) => (x < 10 ? Math.round(x * 10) / 10 : Math.round(x));
      const parts = [session > 0 ? tr('+$1% session', r(session)) : null, weekly > 0 ? tr('+$1% week', r(weekly)) : null].filter(Boolean);
      costText = parts.length ? tr('Last reply $1', parts.join(', ')) : tr('Last reply under 1%');
      costUntil = Date.now() + 9000;
      render();
      setTimeout(render, 9100);
    }

    every(() => render(), 60000);
    addEventListener('resize', () => render(), { signal: life.signal });
    // For the service worker, when the dashboard moves a chat: a hand-off sized for pasting.
    const handoffFor = (to) => { const h = to === 'cursor' ? fitForCursor() : handoffText(PASTE_LIMIT); return { n: h.n, left: h.left, text: h.text, title: title() }; };
    const setReturn = (from) => { if (from && SITES[from.provider]) { returnTo = { provider: from.provider, task: typeof from.task === 'string' ? from.task.slice(0, 120) : null }; if (state) render(); } };
    return { ready: () => !!state, update, chatTokens, replyCost, fullContext: setFull, draft: setDraft, wants, handoffFor, prefill, setReturn };
  })();
})();
