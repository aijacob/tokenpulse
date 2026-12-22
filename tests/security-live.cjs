// Security behaviour that needs a browser: turning a site off stops its open tabs at once, moved
// chat text goes only to the AI the person picked, history is pruned everywhere, and a page can't
// flood TokenPulse or its notifications. Usage: node tests/security-live.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-seclive');
execSync(`rm -rf ${EXT} && mkdir ${EXT}`);
for (const n of ['manifest.json', '_locales', 'src', 'vendor', 'fonts', 'icons', 'images']) execSync(`cp -r ${SRC}/${n} ${EXT}/`);
const cs = `${EXT}/src/content/content.js`;
fs.writeFileSync(cs, fs.readFileSync(cs, 'utf8').replaceAll("attachShadow({ mode: 'closed' })", "attachShadow({ mode: 'open' })"));

const ORG = '11111111-2222-3333-4444-555555555555';
const CHAT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const html = `<!doctype html><html><head><title>Old Port launch plan - Claude</title></head><body style="margin:0;height:100vh;display:flex;align-items:flex-end">
<div id="log"><div data-testid="user-message">Plan the Old Port Solutions launch week.</div><div class="font-claude-response">Day one: the website goes live.</div></div>
<fieldset style="width:640px"><div class="ed" style="min-height:48px" contenteditable="true" data-testid="chat-input"></div></fieldset>
<script>document.cookie='lastActiveOrg=${ORG}; path=/';</script></body></html>`;
let failed = 0;
const ok = (name, v, info = '') => { if (!v) failed++; console.log(`  ${v ? 'pass' : 'FAIL'}  ${name}${info !== '' ? ` (${info})` : ''}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tps-')), {
    headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1280, height: 800 },
  });
  let usageCalls = 0;
  await ctx.route('https://claude.ai/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/api/organizations') return route.fulfill({ json: [{ uuid: ORG, name: 'Old Port Solutions', capabilities: ['chat', 'claude_pro'] }] });
    if (u.pathname.endsWith('/usage')) { usageCalls++; return route.fulfill({ json: { limits: [{ kind: 'session', percent: 40, resets_at: new Date(Date.now() + 36e5).toISOString() }] } }); }
    if (u.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: 'text/html', body: html });
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  await wait(1500);
  const d = await ctx.newPage();
  await d.goto(`chrome-extension://${id}/src/options/options.html`);
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  d.on('pageerror', (e) => errs.push(e.message));
  await p.goto(`https://claude.ai/chat/${CHAT}`);
  await wait(5000);
  const boxes = () => p.locator('tokenpulse-pill, tokenpulse-bar, tokenpulse-side, tokenpulse-top').evaluateAll((l) => l.filter((n) => getComputedStyle(n).display !== 'none').length);
  const tokens = () => d.evaluate(async () => { const db = await import('/src/background/db.js'); return JSON.stringify(await db.get('tok:chats', {})); });
  const say = (text) => p.evaluate((t) => { const n = document.createElement('div'); n.setAttribute('data-testid', 'user-message'); n.textContent = t; document.querySelector('#log').append(n); }, text);
  const ask = (type, extra = {}) => d.evaluate((m) => chrome.runtime.sendMessage(m), { type, ...extra });

  // ---------- off means off, on the tab that is already open ----------
  const shown = await boxes();
  ok('Boxes on the page while the site is on', shown > 0, shown);
  await ask('ui:disable', { provider: 'claude' });
  await wait(600);
  ok('Boxes are gone once the site is turned off', (await boxes()) === 0);
  const before = await tokens();
  usageCalls = 0;
  await say('This is written while Claude is off in TokenPulse.');
  await wait(4500);
  ok('Nothing is counted while it is off', (await tokens()) === before);
  await ask('ui:refresh'); await ask('ui:switch-org', { orgId: ORG });
  await wait(1500);
  ok('No requests to the site while it is off', usageCalls === 0, usageCalls);
  await ask('ui:enable', { provider: 'claude' });
  await wait(4000);
  ok('Turned back on without a reload, once', (await boxes()) === shown, await boxes());
  await say('And this one once Claude is on again.');
  await wait(4500);
  ok('Counting works again', (await tokens()) !== before);

  // ---------- a page that floods the relay ----------
  await sw.evaluate(() => { globalThis.__n = 0; chrome.runtime.onMessage.addListener((m) => { if (m?.type === 'hr:turn-start') globalThis.__n++; }); });
  await p.evaluate(() => { for (let i = 0; i < 1000; i++) window.postMessage({ __tokenpulse: 1, type: 'turn-start' }, location.origin); });
  await wait(1500);
  const n = await sw.evaluate(() => globalThis.__n);
  ok('A page can pass on at most 60 signals a minute', n > 0 && n <= 60, n);

  // ---------- modules, run in one of TokenPulse's own pages ----------
  const r = await d.evaluate(async () => {
    const t = await import('/src/background/transfer.js');
    const db = await import('/src/background/db.js');
    const { prune } = await import('/src/background/tokens.js');
    const { fire } = await import('/src/background/notify.js');
    const { normalize } = await import('/src/lib/settings.js');
    const { DEFAULT_SETTINGS } = await import('/src/lib/settings.js');
    const out = {};

    const made = [];
    const create = chrome.tabs.create; chrome.tabs.create = async () => { const x = { id: 900 + made.length }; made.push(x); return x; };
    await t.openWith('chatgpt', 'private text', { provider: 'claude', tabId: 1, url: 'https://claude.ai/chat/x', task: null });
    const tab = made[0].id;
    const wrong = t.take(tab, 'grok');
    out.wrongSite = wrong.text === null && wrong.from === null;
    out.rightSite = t.take(tab, 'chatgpt').text === 'private text';
    out.once = t.take(tab, 'chatgpt').text === null;
    out.backWrong = (await t.back(tab, 'reply', 'grok')) === false;
    chrome.tabs.create = create;

    const DAY = 864e5, old = Date.now() - 90 * DAY, now = Date.now();
    await db.set({
      'claude:turns:o1': [{ t: old, conv: 'a', title: 'Old' }, { t: now, conv: 'b', title: 'New' }],
      'claude:seen:o1': { conversationId: 'a', title: 'Old', at: old },
      'claude:open:o1': { conv: 'a', title: 'Old', startedAt: old },
      'claude:seen:o2': { conversationId: 'b', title: 'New', at: now },
    });
    await prune(60);
    out.turns = JSON.stringify((await db.get('claude:turns:o1')).map((x) => x.title)) === '["New"]';
    out.titles = (await db.get('claude:seen:o1')) === null && (await db.get('claude:open:o1')) === null && (await db.get('claude:seen:o2'))?.title === 'New';

    const s = normalize({ ...DEFAULT_SETTINGS, notify: { ...DEFAULT_SETTINGS.notify, quiet: { on: false, start: 0, end: 0 } } });
    await db.remove(['fired:shown']);
    let shown = 0;
    for (let i = 0; i < 60; i++) if (await fire(s, `flood|${i}`, 'Test', 'Test')) shown++;
    out.notifications = shown;
    return out;
  });
  ok('Moved text is not given to another site', r.wrongSite);
  ok('Moved text reaches the AI the person picked, once', r.rightSite && r.once);
  ok('A reply can only be sent back from that AI', r.backWrong);
  ok('Old Claude replies are pruned with the rest of the history', r.turns);
  ok('Old chat titles are pruned too', r.titles);
  ok('At most 30 notifications an hour', r.notifications <= 30 && r.notifications > 0, r.notifications);
  ok('No page errors', !errs.length, errs.join(' | '));
  await ctx.close();
  console.log(failed ? `\n${failed} failed` : '\nAll passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
