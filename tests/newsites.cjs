// Kimi and Cursor: Kimi chats are counted and can be moved in and out (its message box is a
// Lexical editor that only takes pasted text), and Cursor's plan usage is read from its dashboard
// and a chat can be sent to the Cursor app through its prompt link.
// Usage: node tests/newsites.cjs <out-dir>
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-newsites');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'tp-newsites-shots');
fs.mkdirSync(OUT, { recursive: true });
execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);
const man = JSON.parse(fs.readFileSync(`${EXT}/manifest.json`));
man.host_permissions = [...(man.host_permissions || []), ...(man.optional_host_permissions || [])];
fs.writeFileSync(`${EXT}/manifest.json`, JSON.stringify(man));
const cs = `${EXT}/src/content/content.js`;
fs.writeFileSync(cs, fs.readFileSync(cs, 'utf8').replaceAll("attachShadow({ mode: 'closed' })", "attachShadow({ mode: 'open' })"));

const KCHAT = '19e9852c-9fc2-8543-8000-000026aada1e';
const now = Date.now();
// The structure of a kimi.com chat page (checked December 2026), and a stand-in for its Lexical
// message box: typed-in text from scripts is refused, a paste is taken.
const kimiPage = (msgs) => `<!doctype html><html><head><title>Old Port brand voice - Kimi</title><style>
body { margin: 0; background: #0f0f10; color: #eee; font-family: system-ui; display: flex; height: 100vh; }
main { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; padding-bottom: 40px; }
.message-list { width: 720px; }
.chat-input { width: 720px; border-radius: 24px; background: #1c1c1e; padding: 14px 18px; box-sizing: border-box; }
.chat-input-editor { min-height: 48px; outline: none; white-space: pre-wrap; }
aside { width: 260px; height: 100vh; background: #151517; }
</style></head><body><aside class="next-sidebar"><section class="next-sidebar__section"><a href="/mykimi">My Kimi</a><br><a href="/plugins">Plugins</a><br><a href="/tasks">Task center</a></section>
<section class="next-sidebar-section">Projects</section><section class="next-sidebar-section">Chats<br><a href="/chat/${KCHAT}">Old Port brand voice</a></section></aside><main><div class="message-list">${msgs}</div>
<div class="chat-editor-content"><div class="chat-input"><div class="chat-input-editor" contenteditable="true" role="textbox" data-lexical-editor="true"></div></div></div></main>
<script>
const ed = document.querySelector('.chat-input-editor');
ed.addEventListener('beforeinput', (e) => e.preventDefault());
ed.addEventListener('paste', (e) => { e.preventDefault(); ed.textContent += e.clipboardData.getData('text/plain'); ed.dispatchEvent(new Event('input', { bubbles: true })); });
</script></body></html>`;
const turn = (u, a) => `<div class="segment segment-user"><div class="segment-content"><div class="user-content">${u}</div></div></div>
<div class="segment segment-assistant"><div class="process-flow__segment">Thinking about it</div><div class="markdown-container"><div class="markdown">${a}</div></div></div>`;
const kimiChat = kimiPage(turn('Write three taglines for Old Port Solutions.', 'One: Strategy that ships. Two: Brands built in the UAE. Three: From idea to harbour.')
  + turn('Make the second one longer.', 'Brands built in the UAE, for the region and beyond, by one team for strategy, design and media.'));

// cursor.com: the dashboard endpoints with the field names of a signed-in reply (19 Dec 2026).
const start = now - 10 * 86400e3, end = now + 21 * 86400e3;
const period = { billingCycleStart: String(start), billingCycleEnd: String(end), planUsage: { remainingBonus: false, autoPercentUsed: 31.5, apiPercentUsed: 12.25, totalPercentUsed: 43.75 }, spendLimitUsage: { limitType: 'user' }, displayMessage: "You've used 44% of your included usage" };
const summary = { billingCycleStart: new Date(start).toISOString(), billingCycleEnd: new Date(end).toISOString(), membershipType: 'pro', limitType: 'user', isUnlimited: false, individualUsage: { plan: { enabled: true, used: 0, limit: 0, remaining: 0, autoPercentUsed: 31.5, apiPercentUsed: 12.25, totalPercentUsed: 43.75 } } };
const pool = { currentPeriodStart: new Date(now - 2 * 86400e3).toISOString(), nextResetTimestampUtc: new Date(now + 5 * 86400e3).toISOString(), usagePercent: 18, grokPlanLabel: 'Grok Bot Plan', cursorPlanName: 'Pro', includedLimitZero: false };

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpn-')), {
    headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1440, height: 900 },
  });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.kimi.ai' });
  await ctx.route('https://www.kimi.ai/**', (route) => {
    const u = new URL(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: u.pathname.startsWith('/chat/') ? kimiChat : kimiPage('') });
  });
  const seen = [];
  await ctx.route('https://cursor.com/**', (route) => {
    const r = route.request();
    const u = new URL(r.url());
    seen.push(`${r.method()} ${u.pathname}${r.method() === 'POST' ? ` ${r.postData()}` : ''}`);
    if (u.pathname === '/api/dashboard/get-current-period-usage' && r.method() === 'POST') return route.fulfill({ json: period });
    if (u.pathname === '/api/usage-summary') return route.fulfill({ json: summary });
    if (u.pathname === '/api/dashboard/get-sand-usage-status' && r.method() === 'POST') return route.fulfill({ json: pool });
    if (u.pathname.startsWith('/link/prompt')) return route.fulfill({ contentType: 'text/html', body: '<title>Open in Cursor</title><p>Opening Cursor</p>' });
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Overview · Grok Dashboard</title><body style="margin:0;display:flex;background:#111;color:#eee;font-family:system-ui"><nav style="width:264px;height:100vh;display:flex;flex-direction:column;justify-content:space-between"><div><a href="/dashboard">Overview</a><br><a href="/dashboard/cloud-agents/runs">Grok Build</a><br><a href="/dashboard/usage">Usage &amp; Billing</a></div><div><a href="/dashboard/my-settings">My settings</a></div></nav><main>Dashboard</main></body>' });
  });
  // DeepSeek's layout: a dark page, a rounded composer whose own text colour is an accent.
  const dsPage = `<!doctype html><title>DeepSeek - Into the Unknown</title><style>
body { margin: 0; background: #151517; color: #f8faff; font-family: system-ui; display: flex; height: 100vh; }
aside { width: 260px; height: 100vh; background: #1b1b1d; padding: 20px 12px; box-sizing: border-box; }
aside a { color: #f8faff; display: block; padding: 6px 8px; }
main { flex: 1; display: flex; align-items: center; justify-content: center; }
.box { width: 760px; border-radius: 24px; background: #292a2d; color: #4d6bfe; padding: 12px; box-sizing: border-box; }
textarea { width: 100%; min-height: 56px; background: none; border: 0; color: #f8faff; outline: none; resize: none; font: inherit; }
</style><aside><div>New chat</div><div class="list"><div>Today</div><a href="/a/chat/s/abc123def">Old Port launch</a><a href="/a/chat/s/abc124def">Brand voice</a></div></aside>
<main><div class="box"><textarea id="chat-input" placeholder="Message DeepSeek"></textarea><div class="tools"><button>DeepThink</button> <button>Smart Search</button></div></div></main>`;
  await ctx.route('https://chat.deepseek.com/**', (route) => route.fulfill({ contentType: 'text/html', body: dsPage }));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  await new Promise((r) => setTimeout(r, 1500));
  const errs = [];

  // Kimi: messages are found and counted
  const k = await ctx.newPage();
  k.on('pageerror', (e) => errs.push(e.message));
  await k.goto(`https://www.kimi.ai/chat/${KCHAT}`);
  await k.waitForTimeout(4000);
  // Messages already on the page when it opens are history; a new turn is counted.
  await k.evaluate((html) => document.querySelector('.message-list').insertAdjacentHTML('beforeend', html), turn('And a Arabic version for oldport.ae?', 'بالتأكيد: علامات تجارية تُبنى في الإمارات، للمنطقة وما بعدها.'));
  await k.waitForTimeout(5000);
  const chats = await sw.evaluate(async () => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    return new Promise((r) => { const g = db.transaction('kv').objectStore('kv').get('tok:chats'); g.onsuccess = () => r(g.result); });
  });
  const row = chats?.[`kimi|${KCHAT}`];
  console.log('kimi chat counted', !!row, row && row.msgs, row && row.in > 0 && row.out > 0, row?.title);
  console.log('kimi bar', await k.locator('tokenpulse-bar').count() + await k.locator('tokenpulse-pill').count() > 0, 'kimi side after menu', await k.evaluate(() => document.querySelector('tokenpulse-side')?.previousElementSibling?.className));
  await k.screenshot({ path: `${OUT}/kimi.png` });
  // The display options in the left panel: labels stay on one line inside their highlight.
  await k.locator('tokenpulse-side button.icon').last().click();
  await k.waitForTimeout(300);
  const segs = await k.locator('tokenpulse-side .seg button').evaluateAll((bs) => bs.map((b) => ({ t: b.textContent, lines: Math.round(b.getBoundingClientRect().height / parseFloat(getComputedStyle(b).lineHeight || 14)), fits: b.scrollWidth <= b.clientWidth + 1 })));
  console.log('quick options', JSON.stringify(segs));
  await k.locator('tokenpulse-side').screenshot({ path: `${OUT}/kimi-side-options.png` });

  // Kimi -> Cursor: the prompt link opens with the chat in it, within Cursor's 10,000 characters
  const top = k.locator('tokenpulse-top');
  await top.locator('.chip').click();
  await k.waitForTimeout(400);
  // The first choice only explains that cursor.com receives the text in a link; the second one sends.
  const tabsBefore = ctx.pages().length;
  await top.locator('button.act', { hasText: 'Cursor' }).click();
  await k.waitForTimeout(800);
  console.log('cursor asks first', ctx.pages().length === tabsBefore, await top.locator('.tnote').innerText().catch(() => 'no note'));
  await k.screenshot({ path: `${OUT}/kimi-cursor-notice.png` });
  const opened = ctx.waitForEvent('page');
  await top.locator('button.act', { hasText: 'Cursor' }).click();
  const c = await opened;
  const link = c.url();
  const text = new URL(link).searchParams.get('text') || '';
  console.log('kimi -> cursor link', link.startsWith('https://cursor.com/link/prompt?text='), link.length <= 10000, text.startsWith("I'm bringing over a conversation from Kimi"), text.includes('From idea to harbour'));
  await k.waitForTimeout(500);
  console.log('cursor note', await top.locator('.tnote').innerText().catch(() => ''));
  const clip = await k.evaluate(() => navigator.clipboard.readText());
  console.log('whole chat on clipboard', clip.includes('Make the second one longer'));
  await c.close();

  // A long chat is shortened to fit the link
  await k.evaluate(() => {
    const list = document.querySelector('.message-list');
    for (let i = 0; i < 8; i++) list.insertAdjacentHTML('beforeend', `<div class="segment segment-user"><div class="user-content">Question ${i} ${'about the Old Port brand book '.repeat(40)}</div></div><div class="segment segment-assistant"><div class="markdown-container">Answer ${i} ${'with colours, type and tone of voice for oldport.ae '.repeat(60)}</div></div>`);
  });
  await k.waitForTimeout(1500);
  const opened2 = ctx.waitForEvent('page');
  await top.locator('button.act', { hasText: 'Cursor' }).click();
  const c2 = await opened2;
  console.log('long chat link fits', c2.url().length <= 10000, (new URL(c2.url()).searchParams.get('text') || '').includes('left out to fit') || (new URL(c2.url()).searchParams.get('text') || '').includes('[cut to fit]'), c2.url().length);
  await c2.close();

  // Into Kimi: text sent from another chat lands in its message box by paste
  const r = await sw.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://www.kimi.ai/*' });
    return tabs.length;
  });
  await k.evaluate(() => { document.querySelector('.chat-input-editor').textContent = ''; });
  const filled = await k.evaluate(() => new Promise((res) => {
    chrome.runtime?.id; // page cannot reach the extension; the service worker sends the prefill
    res(true);
  }));
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.kimi.ai/*' }))[0].id);
  await sw.evaluate(async (t) => chrome.tabs.sendMessage(t, { type: 'tp:prefill', text: 'Here is what Claude said:\n\nKeep the second tagline.' }, { frameId: 0 }), tabId);
  await k.waitForTimeout(600);
  const kbox = await k.locator('.chat-input-editor').innerText();
  console.log('prefill into kimi', r === 1 && filled, kbox.includes('Keep the second tagline.'), kbox.includes('\n'));

  // Kimi links follow the address in use (kimi.ai here)
  const origin = await sw.evaluate(async () => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    return new Promise((r) => { const g = db.transaction('kv').objectStore('kv').get('origin:kimi'); g.onsuccess = () => r(g.result); });
  });
  console.log('kimi origin remembered', origin);

  // Cursor: plan usage from an open dashboard tab
  const cd = await ctx.newPage();
  cd.on('pageerror', (e) => errs.push(e.message));
  await cd.goto('https://cursor.com/dashboard');
  await cd.waitForTimeout(4000);
  console.log('cursor requests', [...new Set(seen.filter((x) => x.includes('/api/')))].join(' | '));
  await cd.waitForTimeout(2500);
  console.log('cursor.com: no bar, section in its panel', (await cd.locator('tokenpulse-pill:visible, tokenpulse-bar, tokenpulse-top').count()) === 0, await cd.locator('nav tokenpulse-side').count(), (await cd.locator('tokenpulse-side').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120));
  await cd.screenshot({ path: `${OUT}/cursor-side.png` });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.setViewportSize({ width: 420, height: 900 });
  await p.goto(`chrome-extension://${id}/src/ui/panel.html`);
  await p.waitForTimeout(1500);
  const tabLimits = p.locator('#tab-limits');
  if (await tabLimits.count()) await tabLimits.click();
  await p.waitForTimeout(800);
  const body = await p.locator('body').innerText();
  console.log('panel cursor rows', /Cursor/.test(body), body.includes('Included usage'), body.includes('44%'), body.includes('Auto and Composer'), body.includes('31%') || body.includes('32%'), body.includes('Grok Bot Plan'), body.includes('18%'), body.includes('Pro plan'));
  await p.screenshot({ path: `${OUT}/panel-cursor.png`, fullPage: true });

  // A free plan with no included usage says so instead of showing 0%
  const m = await import(path.join(SRC, 'src/background/cursor.js'));
  const free = m.parseCursor({ billingCycleStart: '1796533758245', billingCycleEnd: '1799212158245', planUsage: { totalPercentUsed: 0, autoPercentUsed: 0, apiPercentUsed: 0 } }, { membershipType: 'free', isUnlimited: false }, { cursorPlanName: 'Free', includedLimitZero: true });
  console.log('free plan parse', free?.plan, free?.noIncluded, free?.pool, typeof free?.end);
  // DeepSeek: the bar sits below the rounded box, in a readable colour; the section sits in the panel.
  const ds = await ctx.newPage();
  ds.on('pageerror', (e) => errs.push(e.message));
  await ds.goto('https://chat.deepseek.com/');
  await ds.waitForTimeout(4500);
  const dsBar = await ds.evaluate(() => {
    const host = document.querySelector('tokenpulse-bar');
    const box = document.querySelector('.box');
    const w = host?.shadowRoot?.querySelector('.w');
    return host && { outside: host.previousElementSibling === box, color: w && getComputedStyle(w).color, theme: w?.dataset.theme, text: w?.textContent.slice(0, 60) };
  });
  console.log('deepseek bar', JSON.stringify(dsBar), 'side', await ds.locator('aside tokenpulse-side').count(), await ds.evaluate(() => document.querySelector('tokenpulse-side')?.nextElementSibling?.className));
  await ds.screenshot({ path: `${OUT}/deepseek.png` });
  console.log('errors', errs.join(' | ') || 'none');
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
