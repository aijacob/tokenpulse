// End-to-end test for TokenPulse v2 against mocked AI sites.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const SRC = process.env.TP_SRC || path.resolve(__dirname, '..');
const EXT = path.join(require('os').tmpdir(), 'tokenpulse-test');
const OUT = process.argv[2] || path.join(require('os').tmpdir(), 'tokenpulse-shots');
fs.mkdirSync(OUT, { recursive: true });
execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);
const man = JSON.parse(fs.readFileSync(`${EXT}/manifest.json`));
// The fixed development id the companion test below trusts, as in the unpacked build.
man.key = fs.readFileSync(path.join(SRC, 'scripts', 'dev-key.txt'), 'utf8').trim();
man.host_permissions = [...(man.host_permissions || []), ...(man.optional_host_permissions || [])]; // pre-granted for the test only
man.permissions = [...man.permissions, 'nativeMessaging'];
const FAKE_HOME = process.env.TP_FAKE_HOME || '';
fs.writeFileSync(`${EXT}/manifest.json`, JSON.stringify(man, null, 2));

const ORG = '11111111-2222-3333-4444-555555555555';
const CLAUDE_CHAT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const now = Date.now();
const st = {
  session: 31, weekly: 58, opus: 22,
  sessionReset: new Date(now + 2.3 * 3600e3).toISOString(),
  weeklyReset: new Date(now + 3.4 * 864e5).toISOString(),
  grokLeft: 14,
};
const log = (...a) => console.log('[e2e]', ...a);

const usage = () => ({
  limits: [
    { kind: 'session', percent: st.session, resets_at: st.sessionReset },
    { kind: 'weekly_all', percent: st.weekly, resets_at: st.weeklyReset },
    { kind: 'weekly_scoped', percent: st.opus, resets_at: st.weeklyReset, scope: { model: { display_name: 'Opus' } } },
  ],
  spend: { enabled: true, used: { amount_minor: 420, currency: 'USD' }, limit: { amount_minor: 5000, currency: 'USD' } },
  pace: { state: 'on_track' },
});

const page = (title, body, script = '') => `<!doctype html><html><head><title>${title}</title></head>
<body style="font-family:sans-serif;margin:0;background:#fff;color:#222"><div style="max-width:720px;margin:40px auto;padding:0 20px" id="thread">${body}</div>
<script>${script}</script></body></html>`;

const lorem = (n) => 'Old Port brand strategy for the Dubai launch covers positioning, the tone of voice and the first quarter content plan. '.repeat(n);

const SITES = {
  'claude.ai': () => page('Old Port Q1 brand brief - Claude',
    `<div data-testid="user-message">${lorem(2)}</div><div class="font-claude-response">${lorem(8)}</div>`,
    `document.cookie='lastActiveOrg=${ORG}; path=/';
     window.send = async () => {
       const u = document.createElement('div'); u.setAttribute('data-testid','user-message'); u.textContent = 'Write the launch email for Old Port Solutions, three variants.'; thread.append(u);
       const r = await fetch('/api/organizations/${ORG}/chat_conversations/${CLAUDE_CHAT}/completion', { method: 'POST', body: '{}' });
       const a = document.createElement('div'); a.className = 'font-claude-response'; a.setAttribute('data-is-streaming','true'); thread.append(a);
       const rd = r.body.getReader(); const dec = new TextDecoder();
       for (;;) { const { done, value } = await rd.read(); if (done) break; a.textContent += ' Variant one: Old Port Solutions helps brands grow across the UAE with strategy, design and media.'; }
       a.setAttribute('data-is-streaming','false');
     };`),
  'chatgpt.com': () => page('oldport.ae landing page copy - ChatGPT',
    `<div data-message-author-role="user"><div class="whitespace-pre-wrap">Rewrite the hero for oldport.ae</div></div><div data-message-author-role="assistant"><div class="markdown">${lorem(6)}</div></div>`,
    `fetch('/backend-api/conversation/init', { method: 'POST', body: '{}' });
     fetch('/backend-api/wham/usage');
     window.send = () => { const u = document.createElement('div'); u.setAttribute('data-message-author-role','user'); u.innerHTML = '<div class=whitespace-pre-wrap>Make it shorter and add a call to action for the Old Port audit.</div>'; thread.append(u);
       setTimeout(() => { const a = document.createElement('div'); a.setAttribute('data-message-author-role','assistant'); a.innerHTML = '<div class=markdown>${lorem(5)}</div>'; thread.append(a); }, 400); };`),
  'grok.com': () => page('Old Port pricing research - Grok',
    `<div data-testid="user-message">Compare agency retainer prices in the UAE for Old Port</div><div data-testid="assistant-message">${lorem(4)}</div>`,
    `fetch('/rest/rate-limits', { method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify({ requestKind: 'DEFAULT', modelName: 'grok-4' }) });`),
  'gemini.google.com': () => page('Old Port media plan - Gemini',
    `<user-query><div class="query-text">Draft a media plan for Old Port in Sharjah</div></user-query><model-response><message-content>${lorem(7)}</message-content></model-response>`),
};

(async () => {
  const dirPre = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tp-profile-'));
  if (FAKE_HOME) {
    // Register the companion for this test profile, the way the installer does for a real one.
    const nm = path.join(dirPre, 'NativeMessagingHosts');
    fs.mkdirSync(nm, { recursive: true });
    const launcher = path.join(dirPre, 'tp-host.sh');
    fs.writeFileSync(launcher, `#!/bin/sh\nexport HOME="${FAKE_HOME}"\nexport PATH="${FAKE_HOME}/bin:$PATH"\nexec "${process.execPath}" "${path.join(SRC, 'companion', 'host.mjs')}" "$@"\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(nm, 'com.oldport.tokenpulse.json'), JSON.stringify({ name: 'com.oldport.tokenpulse', description: 'test', path: launcher, type: 'stdio', allowed_origins: ['chrome-extension://dihlnjgcppnbkmbhdhcbnneidlmdihae/'] }));
  }
  const dir = dirPre || fs.mkdtempSync(path.join(require('os').tmpdir(), 'tp-profile-'));
  const ctx = await chromium.launchPersistentContext(dir, {
    headless: true, channel: 'chromium',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    viewport: { width: 1280, height: 820 },
  });
  const routes = async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const host = url.hostname;
    if (host === 'claude.ai') {
      if (url.pathname === '/api/organizations') return route.fulfill({ json: [{ uuid: ORG, name: 'Old Port Solutions', capabilities: ['chat', 'claude_max'] }] });
      if (url.pathname === `/api/organizations/${ORG}/usage`) return route.fulfill({ json: usage() });
      if (url.pathname.endsWith('/prepaid/credits')) return route.fulfill({ json: { amount: 1250 } });
      if (url.pathname.endsWith('/completion')) { st.session += 3; st.weekly += 1; return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: 'data: {}\n\n'.repeat(4) }); }
    }
    if (host === 'grok.com' && url.pathname === '/rest/rate-limits') {
      return route.fulfill({ json: { remainingQueries: st.grokLeft, totalQueries: 20, windowSizeSeconds: 7200, waitTimeSeconds: 2400 } });
    }
    if (host === 'chatgpt.com' && url.pathname === '/backend-api/wham/usage') {
      return route.fulfill({ json: { plan_type: 'plus', rate_limit: { primary_window: { used_percent: 18, reset_at: Math.floor(now / 1000) + 9000, limit_window_seconds: 18000 }, secondary_window: { used_percent: 37, reset_at: Math.floor(now / 1000) + 4 * 86400, limit_window_seconds: 604800 } } } });
    }
    if (host === 'chatgpt.com' && url.pathname === '/backend-api/conversation/init') {
      return route.fulfill({ json: { blocked_features: [], model_limits: [{ model_slug: 'gpt-5-pro', resets_after: new Date(now + 5 * 3600e3).toISOString(), limit: 50 }] } });
    }
    const site = SITES[host];
    if (site) return route.fulfill({ status: 200, contentType: 'text/html', body: site() });
    return route.fulfill({ status: 404, body: '' });
  };
  for (const h of Object.keys(SITES)) await ctx.route(`https://${h}/**`, routes);

  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  sw.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') log('sw', m.type(), m.text()); });
  await new Promise((r) => setTimeout(r, 1500));
  for (const p of ctx.pages()) if (p.url().includes('options')) { await p.close(); }

  const regs = await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts().then((r) => r.map((x) => x.id)));
  log('registered', regs.join(','));

  const tabs = {};
  const open = async (host, pathName) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => log('pageerror', host, e.message));
    await p.goto(`https://${host}${pathName}`);
    tabs[host] = p;
    return p;
  };
  await open('claude.ai', `/chat/${CLAUDE_CHAT}`);
  await open('chatgpt.com', '/c/6761b0a2-0000-8000-aaaa-0123456789ab');
  await open('grok.com', '/c/abc123def456');
  await open('gemini.google.com', '/app/4f8e1c2d9a7b');
  await new Promise((r) => setTimeout(r, 5000));

  // New activity on Claude and ChatGPT.
  await tabs['claude.ai'].bringToFront();
  await tabs['claude.ai'].evaluate(() => window.send());
  await tabs['chatgpt.com'].evaluate(() => window.send());
  await new Promise((r) => setTimeout(r, 4500));
  await tabs['claude.ai'].screenshot({ path: `${OUT}/pill-claude.png`, clip: { x: 560, y: 640, width: 720, height: 120 } });
  await new Promise((r) => setTimeout(r, 9000));

  const dump = () => sw.evaluate(async () => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    const t = db.transaction('kv').objectStore('kv');
    const keys = await new Promise((r) => { const q = t.getAllKeys(); q.onsuccess = () => r(q.result); });
    const out = {};
    for (const k of keys) out[k] = await new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => r(q.result); });
    return out;
  });
  let d = await dump();
  log('keys', Object.keys(d).join(', '));
  log('hours', JSON.stringify(d['tok:hours']));
  log('chats', Object.values(d['tok:chats'] || {}).map((c) => `${c.provider}:${c.title}:in${c.in}/out${c.out}/ctx${c.context}`).join(' | '));
  log('claude turns', JSON.stringify((d[`claude:turns:${ORG}`] || []).map((t) => [t.title, t.session, t.weekly, t.measured])));
  log('grok', JSON.stringify(d['grok:limits']));
  log('chatgpt', JSON.stringify(d['chatgpt:limits']));
  log('reading', JSON.stringify(d.reading));
  log('badge', await sw.evaluate(() => chrome.action.getBadgeText({})));
  log('stored text anywhere?', JSON.stringify(d).includes('Old Port brand strategy for the Dubai launch'));

  // Security: a page cannot reach the IndexedDB, and forged messages are refused.
  const forged = await tabs['claude.ai'].evaluate(() => { try { return typeof chrome !== 'undefined' && !!chrome.runtime?.sendMessage; } catch { return false; } });
  log('page sees chrome.runtime.sendMessage?', forged);
  await tabs['claude.ai'].evaluate(() => window.postMessage({ __tokenpulse: 1, type: 'grok-limits', model: 'x', data: {} }, location.origin));
  await tabs['claude.ai'].evaluate(() => window.postMessage({ __tokenpulse: 1, type: 'turn-start', conversationId: '<img src=x onerror=alert(1)>' }, location.origin));
  await new Promise((r) => setTimeout(r, 800));
  // Age the forged reply past the 5-minute limit, as if time had passed.
  await sw.evaluate(async (org) => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    const get = (k) => new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => r(q.result); });
    const o = await get(`claude:open:${org}`);
    if (o) { o.startedAt -= 6 * 60e3; await new Promise((r) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(o, `claude:open:${org}`); t.oncomplete = r; }); }
  }, ORG);

  for (const host of ['chatgpt.com', 'grok.com', 'gemini.google.com']) {
    await tabs[host].bringToFront();
    await new Promise((r) => setTimeout(r, 600));
    await tabs[host].screenshot({ path: `${OUT}/pill-${host.split('.')[0]}.png`, clip: { x: 560, y: 640, width: 720, height: 120 } });
  }

  // Seed a realistic two-week history (Old Port work only) for the screenshots.
  await sw.evaluate(async ({ org }) => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    const get = (k) => new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => r(q.result); });
    const put = (k, v) => new Promise((r) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = r; });
    const H = 3600e3, now = Date.now();
    const pad = (n) => String(n).padStart(2, '0');
    const key = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}`; };
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const hours = (await get('tok:hours')) || {};
    const weights = { claude: 1, chatgpt: 0.7, gemini: 0.35, grok: 0.25 };
    for (let i = 14 * 24; i >= 1; i--) {
      const t = now - i * H;
      const d = new Date(t);
      const hr = d.getHours();
      const wd = d.getDay();
      let act = (hr >= 10 && hr <= 13) ? 0.8 : (hr >= 15 && hr <= 23) ? 1 : (hr >= 8 && hr < 10) ? 0.4 : 0.03;
      if (wd === 5 || wd === 6) act *= 0.45;
      if (hr >= 20 && hr <= 22) act *= 1.5;
      for (const [p, w] of Object.entries(weights)) {
        if (rnd() > act) continue;
        const msgs = 1 + Math.floor(rnd() * 6 * w);
        const inn = Math.round(msgs * (300 + rnd() * 900));
        const out = Math.round(msgs * (900 + rnd() * 2600) * w);
        const k = `${key(t)}|${p}`;
        const row = hours[k] || { in: 0, out: 0, msgs: 0 };
        row.in += inn; row.out += out; row.msgs += msgs;
        hours[k] = row;
      }
    }
    await put('tok:hours', hours);
    const chats = (await get('tok:chats')) || {};
    const add = (provider, chatId, title, inn, out, ctx, ago) => { chats[`${provider}|${chatId}`] = { provider, chatId, title, in: inn, out, msgs: 12, context: ctx, first: now - ago - H, last: now - ago }; };
    add('claude', '0b5f2d6e-1111-4c4c-9a9a-123456789abc', 'Old Port Solutions pitch deck outline', 18400, 61200, 74300, 2 * H);
    add('chatgpt', '6761b0a2-1111-8000-aaaa-0123456789ab', 'oldport.ae SEO audit', 9200, 33800, 40100, 5 * H);
    add('gemini', '9c1d3e5f7a2b', 'Old Port Q1 media plan', 4100, 22600, 25800, 8 * H);
    add('claude', '2c7a9e10-2222-4d4d-8b8b-abcdef012345', 'Old Port Solutions services page copy', 7600, 25400, 29900, 26 * H);
    await put('tok:chats', chats);
    const hist = [];
    for (let i = 7 * 24 * 2; i >= 1; i--) {
      const t = now - i * H / 2;
      const hr = new Date(t).getHours();
      const s = hr >= 9 ? Math.min(96, ((hr - 9) % 5) * 18 + Math.round(rnd() * 8)) : 0;
      hist.push({ t, session: s, weekly: Math.min(58, 18 + Math.round((7 * 48 - i) / (7 * 48) * 40)), weekly_opus: Math.round(22 * (7 * 48 - i) / (7 * 48)) });
    }
    hist.push({ t: now - 40 * 60e3, session: 26, weekly: 58, weekly_opus: 22 });
    await put(`claude:hist:${org}`, hist);
    const turns = (await get(`claude:turns:${org}`)) || [];
    turns.unshift(
      { t: now - 5 * H, conv: '0b5f2d6e-1111-4c4c-9a9a-123456789abc', title: 'Old Port Solutions pitch deck outline', session: 9, weekly: 2, measured: true },
      { t: now - 3 * H, conv: '__elsewhere', title: null, session: 6, weekly: 1, measured: false });
    await put(`claude:turns:${org}`, turns);
    await put('settings', { ...(await get('settings')), budgets: { daily: 150000, weekly: 900000, perProvider: { chatgpt: { daily: 40000 } } } });
  }, { org: ORG });

  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 380, height: 1500 });
  await panel.emulateMedia({ colorScheme: 'dark' });
  await panel.goto(`chrome-extension://${id}/src/ui/panel.html`);
  await panel.waitForTimeout(2500);
  const ph = await panel.evaluate(() => document.body.scrollHeight);
  await panel.setViewportSize({ width: 380, height: ph });
  await panel.screenshot({ path: `${OUT}/panel-dark.png` });
  await panel.emulateMedia({ colorScheme: 'light' });
  await panel.waitForTimeout(300);
  await panel.screenshot({ path: `${OUT}/panel-light.png` });
  const sidep = await ctx.newPage();
  await sidep.setViewportSize({ width: 440, height: 980 });
  await sidep.emulateMedia({ colorScheme: 'dark' });
  await sidep.goto(`chrome-extension://${id}/src/ui/panel.html?side=1`);
  await sidep.waitForTimeout(1500);
  await sidep.screenshot({ path: `${OUT}/sidepanel-dark.png` });
  const ttErrors = [];
  panel.on('console', (m) => { if (m.type() === 'error') ttErrors.push(m.text()); });

  const dash = await ctx.newPage();
  await dash.setViewportSize({ width: 1440, height: 1000 });
  dash.on('pageerror', (e) => log('dash error', e.message));
  dash.on('console', (m) => { if (m.type() === 'error') log('dash console', m.text()); });
  await dash.goto(`chrome-extension://${id}/src/dashboard/dashboard.html`);
  await dash.waitForTimeout(2000);
  await dash.emulateMedia({ colorScheme: 'dark' });
  await dash.screenshot({ path: `${OUT}/dashboard-dark.png`, fullPage: true });
  await dash.emulateMedia({ colorScheme: 'light' });
  await dash.screenshot({ path: `${OUT}/dashboard-light.png`, fullPage: true });

  const opt = await ctx.newPage();
  await opt.setViewportSize({ width: 1280, height: 900 });
  opt.on('pageerror', (e) => log('options error', e.message));
  await opt.goto(`chrome-extension://${id}/src/options/options.html`);
  await opt.waitForTimeout(1500);
  await opt.emulateMedia({ colorScheme: 'dark' });
  await opt.screenshot({ path: `${OUT}/settings-dark.png`, fullPage: true });

  // Trusted Types: innerHTML must be refused on extension pages.
  const tt = await opt.evaluate(() => { try { document.body.insertAdjacentHTML('beforeend', '<b>x</b>'); return 'allowed'; } catch (e) { return `blocked: ${e.name}`; } });
  log('trusted types on extension pages:', tt);

  // Settings round trip: change accent and density.
  await opt.evaluate(async () => {
    const st = await chrome.runtime.sendMessage({ type: 'ui:settings' });
    st.accent = 'mint'; st.density = 'compact'; st.theme = 'light';
    st.sections = [{ id: 'tokens', on: true }, { id: 'limits', on: true }, { id: 'pulse', on: false }, { id: 'chats', on: true }, { id: 'peak', on: true }];
    await chrome.runtime.sendMessage({ type: 'ui:set-settings', settings: st });
  });
  await panel.reload();
  await panel.waitForTimeout(1500);
  await panel.screenshot({ path: `${OUT}/panel-custom.png`, fullPage: true });
  await opt.evaluate(async () => {
    const st = await chrome.runtime.sendMessage({ type: 'ui:settings' });
    st.accent = 'pulse'; st.density = 'comfortable'; st.theme = 'system';
    st.sections = null;
    await chrome.runtime.sendMessage({ type: 'ui:set-settings', settings: st });
  });

  // Near-limit state for the pill.
  st.session = 88; st.grokLeft = 2;
  await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:refresh' }));
  await tabs['claude.ai'].bringToFront();
  await tabs['claude.ai'].emulateMedia({ colorScheme: 'dark' });
  await new Promise((r) => setTimeout(r, 1500));
  await tabs['claude.ai'].mouse.click(1280 - 16 - 30, 820 - 96 - 20);
  await new Promise((r) => setTimeout(r, 500));
  await tabs['claude.ai'].screenshot({ path: `${OUT}/pill-claude-open-dark.png`, clip: { x: 520, y: 520, width: 760, height: 260 } });
  const dd = await dump();
  log('open turn', JSON.stringify(dd[`claude:open:${ORG}`]));
  log('turns end', JSON.stringify((dd[`claude:turns:${ORG}`] || []).slice(-3)));
  log('fired', Object.keys(dd.fired || {}).join(' | '));
  log('badge end', await sw.evaluate(() => chrome.action.getBadgeText({})));

  // ---------- coding agents through the companion ----------
  if (FAKE_HOME) {
    const o2 = await ctx.newPage();
    await o2.setViewportSize({ width: 1280, height: 900 });
    o2.on('pageerror', (e) => log('options2 error', e.message));
    await o2.goto(`chrome-extension://${id}/src/options/options.html#agents`);
    await o2.waitForTimeout(800);
    const r = await o2.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:agents-check' }));
    log('agents status', JSON.stringify(r?.agents?.status));
    log('agents totals', JSON.stringify(Object.fromEntries(Object.entries(r?.agents?.summary?.agents || {}).map(([k, v]) => [k, v.total]))));
    log('codex limits', JSON.stringify(r?.agents?.codex));
    log('agents leak?', JSON.stringify(r).includes('SECRET'));
    await o2.reload();
    await o2.waitForTimeout(1200);
    await o2.emulateMedia({ colorScheme: 'dark' });
    const agentsBox = await o2.evaluate(() => { const r = document.querySelector('#agents').getBoundingClientRect(); return { y: r.top + scrollY, h: r.height }; });
    await o2.screenshot({ path: `${OUT}/settings-agents.png`, clip: { x: 220, y: agentsBox.y - 10, width: 900, height: Math.min(1200, agentsBox.h + 20) }, fullPage: true });
    await o2.evaluate(() => scrollTo(0, 0));
    await o2.screenshot({ path: `${OUT}/settings-top-dark.png` });

    await panel.emulateMedia({ colorScheme: 'dark' });
    await panel.setViewportSize({ width: 380, height: 1600 });
    await panel.reload();
    await panel.waitForTimeout(2000);
    const ph2 = await panel.evaluate(() => document.body.scrollHeight);
    await panel.setViewportSize({ width: 380, height: ph2 });
    await panel.screenshot({ path: `${OUT}/panel-agents-dark.png` });
    for (const scheme of ['dark', 'light']) {
      await panel.emulateMedia({ colorScheme: scheme });
      for (const tab of ['overview', 'limits', 'tokens', 'agents']) {
        await panel.setViewportSize({ width: 380, height: 1600 });
        await panel.click(`#tab-${tab}`);
        await panel.waitForTimeout(tab === 'overview' ? 1300 : 500);
        const hh = await panel.evaluate(() => document.body.scrollHeight);
        await panel.setViewportSize({ width: 380, height: hh });
        await panel.screenshot({ path: `${OUT}/tab-${tab}-${scheme}.png` });
      }
    }
    // Hover interactions: a ring legend row and the pulse line.
    await panel.emulateMedia({ colorScheme: 'dark' });
    await panel.setViewportSize({ width: 380, height: 900 });
    await panel.click('#tab-overview');
    await panel.waitForTimeout(1200);
    const rows = await panel.$$('.rrow');
    if (rows[1]) { await rows[1].hover(); await panel.waitForTimeout(300); }
    await panel.screenshot({ path: `${OUT}/hover-ring.png`, clip: { x: 0, y: 90, width: 380, height: 260 } });
    const hit = await panel.$('.pulse .hit');
    if (hit) { const b = await hit.boundingBox(); await panel.mouse.move(b.x + b.width * 0.8, b.y + b.height / 2); await panel.waitForTimeout(300);
      await panel.screenshot({ path: `${OUT}/hover-pulse.png`, clip: { x: 0, y: Math.max(0, b.y - 120), width: 380, height: 260 } }); }
    const badge = await panel.$('.badge');
    if (badge) { await badge.hover(); await panel.waitForTimeout(300); const b = await badge.boundingBox();
      await panel.screenshot({ path: `${OUT}/hover-badge.png`, clip: { x: 0, y: Math.max(0, b.y - 110), width: 380, height: 200 } }); }

    await dash.bringToFront();
    await dash.reload();
    await dash.waitForTimeout(2000);
    await dash.emulateMedia({ colorScheme: 'dark' });
    await dash.screenshot({ path: `${OUT}/dashboard-agents-dark.png`, fullPage: true });
    await dash.setViewportSize({ width: 1440, height: 1000 });
    const col = (await dash.$$('.bars .col'))[10];
    if (col) { const b = await col.boundingBox(); await dash.mouse.move(b.x + b.width / 2, b.y + b.height * 0.7); await dash.waitForTimeout(300);
      await dash.screenshot({ path: `${OUT}/dash-hover.png`, fullPage: true, clip: { x: Math.max(0, b.x - 400), y: Math.max(0, b.y + (await dash.evaluate(() => scrollY)) - 160), width: 760, height: 420 } }); }
    await dash.evaluate(() => scrollTo(0, 0));
    await dash.screenshot({ path: `${OUT}/dash-top-dark.png` });
    await dash.emulateMedia({ colorScheme: 'light' });
    await dash.screenshot({ path: `${OUT}/dash-top-light.png` });

    // Claude usage while Claude Code is busy and no chat is in view is labelled Claude Code.
    await sw.evaluate(async (org) => {
      const req = indexedDB.open('tokenpulse');
      const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
      await new Promise((r) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').delete(`claude:seen:${org}`); t.objectStore('kv').delete(`claude:open:${org}`); t.oncomplete = r; });
    }, ORG);
    st.session = 93;
    await o2.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:refresh' }));
    const dd2 = await dump();
    log('claude code attribution', JSON.stringify((dd2[`claude:turns:${ORG}`] || []).slice(-1)));
    log('codex web limits source', JSON.stringify(dd2['agents:codex']?.source));
  }

  // ---------- v2.3 checks ----------
  const getS = () => sw.evaluate(async () => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    return new Promise((r) => { const g = db.transaction('kv').objectStore('kv').get('settings'); g.onsuccess = () => r(g.result); });
  });
  const o3 = await ctx.newPage();
  await o3.goto(`chrome-extension://${id}/src/options/options.html#pill`);
  await new Promise((r) => setTimeout(r, 800));
  const paceBox = o3.getByLabel('Ahead of pace, on track or behind pace');
  const chatBox = o3.getByLabel('Tokens in this chat');
  await paceBox.click(); await new Promise((r) => setTimeout(r, 900));
  await chatBox.click(); await new Promise((r) => setTimeout(r, 900));
  const s1 = await getS();
  log('settings save keeps both edits', s1.pill.items.pace === false && s1.pill.items.chat === false, JSON.stringify(s1.pill.items));
  await paceBox.click(); await new Promise((r) => setTimeout(r, 900));
  await chatBox.click(); await new Promise((r) => setTimeout(r, 900));
  await o3.evaluate(() => scrollTo(0, 0));
  await o3.locator('#cost').scrollIntoViewIfNeeded();
  await o3.screenshot({ path: `${OUT}/settings-cost.png` });
  await o3.locator('#alerts').scrollIntoViewIfNeeded();
  await o3.screenshot({ path: `${OUT}/settings-alerts.png` });

  // Rotate badge
  const cur = await getS();
  await o3.evaluate((sv) => chrome.runtime.sendMessage({ type: 'ui:set-settings', settings: { ...sv, badge: 'rotate' } }), cur);
  await new Promise((r) => setTimeout(r, 800));
  const b1 = await sw.evaluate(() => chrome.action.getBadgeText({}));
  await sw.evaluate(() => chrome.alarms.create('badge-rotate', { when: Date.now() + 50 }));
  await new Promise((r) => setTimeout(r, 1500));
  const b2 = await sw.evaluate(() => chrome.action.getBadgeText({}));
  log('rotate badge', b1, '->', b2, '|', (await sw.evaluate(() => chrome.action.getTitle({}))).replace(/\n/g, ' / '));

  // Leftover alert: weekly resets in 8 hours with 30% used
  st.weekly = 30; st.weeklyReset = new Date(Date.now() + 8 * 3600e3).toISOString();
  await o3.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:refresh' }));
  await sw.evaluate(() => chrome.alarms.create('poll', { when: Date.now() + 50 }));
  await new Promise((r) => setTimeout(r, 2500));
  const dd3 = await dump();
  log('leftover fired', Object.keys(dd3.fired || {}).filter((k) => k.startsWith('leftover')).join(', ') || 'none');

  // Pill with context share
  await tabs['claude.ai'].bringToFront();
  await new Promise((r) => setTimeout(r, 1500));
  await tabs['claude.ai'].screenshot({ path: `${OUT}/pill-claude-v23.png`, clip: { x: 560, y: 640, width: 720, height: 120 } });

  // Fresh dashboard and panel
  const d4 = await ctx.newPage();
  await d4.setViewportSize({ width: 1440, height: 900 });
  await d4.emulateMedia({ colorScheme: 'dark' });
  await d4.goto(`chrome-extension://${id}/src/dashboard/dashboard.html`);
  await new Promise((r) => setTimeout(r, 1500));
  await d4.screenshot({ path: `${OUT}/dash-v23-dark.png`, fullPage: true });
  await d4.emulateMedia({ colorScheme: 'light' });
  await new Promise((r) => setTimeout(r, 400));
  await d4.screenshot({ path: `${OUT}/dash-v23-light.png`, fullPage: true });
  await d4.setViewportSize({ width: 420, height: 900 });
  await new Promise((r) => setTimeout(r, 600));
  await d4.screenshot({ path: `${OUT}/dash-v23-phone.png`, fullPage: true });
  await d4.setViewportSize({ width: 1440, height: 900 });
  await d4.emulateMedia({ colorScheme: 'dark' });
  await new Promise((r) => setTimeout(r, 600));
  await d4.locator('.hist .hhit').first().scrollIntoViewIfNeeded();
  await d4.evaluate(() => scrollBy(0, 200));
  const hh = await d4.locator('.hist .hhit').first().boundingBox();
  if (hh) { await d4.mouse.move(hh.x + hh.width * 0.6, hh.y + hh.height / 2); await new Promise((r) => setTimeout(r, 300));
    await d4.screenshot({ path: `${OUT}/dash-v23-histhover.png`, clip: { x: 0, y: Math.max(0, hh.y - 140), width: 1440, height: 340 } }); }
  const errs = [];
  d4.on('pageerror', (e) => errs.push(e.message));
  await d4.reload(); await new Promise((r) => setTimeout(r, 1200));
  log('dashboard errors', errs.length ? errs.join(' | ') : 'none');
  const p5 = await ctx.newPage();
  await p5.setViewportSize({ width: 380, height: 600 });
  await p5.emulateMedia({ colorScheme: 'dark' });
  await p5.goto(`chrome-extension://${id}/src/ui/panel.html`);
  await new Promise((r) => setTimeout(r, 1200));
  await p5.locator('#tab-agents').click().catch(() => {});
  await new Promise((r) => setTimeout(r, 600));
  await p5.screenshot({ path: `${OUT}/panel-v23-agents.png`, fullPage: true });

  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
