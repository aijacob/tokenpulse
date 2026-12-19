// Checks the bar in Claude's message box, the usage section in its left panel, and the floating
// pill fallback, on a mocked claude.ai laid out like the real one. Usage: node tests/docks.cjs <out-dir>
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-docks');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'tp-docks-shots');
fs.mkdirSync(OUT, { recursive: true });
execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);
const man = JSON.parse(fs.readFileSync(`${EXT}/manifest.json`));
man.host_permissions = [...(man.host_permissions || []), ...(man.optional_host_permissions || [])];
fs.writeFileSync(`${EXT}/manifest.json`, JSON.stringify(man));

const ORG = '11111111-2222-3333-4444-555555555555';
const now = Date.now();
const usage = {
  limits: [
    { kind: 'session', percent: 7, resets_at: new Date(now + (3 * 60 + 57) * 60e3).toISOString() },
    { kind: 'weekly_all', percent: 93, resets_at: new Date(now + (2 * 60 + 17) * 60e3).toISOString() },
    { kind: 'weekly_scoped', percent: 9, resets_at: new Date(now + (2 * 60 + 17) * 60e3).toISOString(), scope: { model: { display_name: 'Fable' } } },
  ],
};
const link = (href, text) => `<a href="${href}" style="display:block;padding:7px 10px;color:inherit;text-decoration:none;border-radius:8px">${text}</a>`;
const page = `<!doctype html><html><head><title>Old Port launch plan - Claude</title><style>
body { margin: 0; background: #262624; color: #F5F4EF; font-family: system-ui, sans-serif; font-size: 14px; display: flex; height: 100vh; }
nav { width: 270px; background: #1F1E1D; height: 100vh; padding: 12px 8px; box-sizing: border-box; border-right: 1px solid #333; }
main { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.box { width: 640px; border-radius: 20px; background: #30302E; border: 1px solid #3d3d3a; padding: 14px 16px 10px; box-sizing: border-box; }
.ed { min-height: 48px; outline: none; color: #F5F4EF; }
.tools { display: flex; justify-content: space-between; color: #aaa; padding-top: 8px; }
h4 { color: #9a9a95; font-weight: 400; margin: 18px 10px 6px; font-size: 12px; }
</style></head><body>
<nav>${link('/new', 'New chat')}<div class="menu">${link('/recents', 'Chats')}${link('/projects', 'Projects')}${link('/artifacts', 'Artifacts')}${link('/code', 'Code')}${link('/customize', 'Plugins')}</div>
<h4>Starred</h4>${link('/chat/aaaaaaaa-0000-0000-0000-000000000001', 'Old Port company profile')}${link('/chat/aaaaaaaa-0000-0000-0000-000000000002', 'oldport.ae site fixes')}<div class="recents">${link('/chat/aaaaaaaa-0000-0000-0000-000000000003', 'Old Port pitch')}<div>${link('/chats', 'View all')}</div></div></nav>
<main><div style="width:640px;margin-bottom:24px"><div data-testid="user-message">Plan the Old Port Solutions launch week for oldport.ae.</div><div class="font-claude-response">${'Old Port Solutions launch week covers the website, three LinkedIn posts and a short video. '.repeat(12)}</div><div data-testid="user-message">Now expand every post into a full brief.</div><div class="font-claude-response" style="max-height:200px;overflow:hidden">${'Brief: Old Port Solutions positions itself as the strategy partner for UAE brands, with design and media under one roof. '.repeat(2600)}</div></div>
<div class="box"><fieldset style="border:0;margin:0;padding:0"><div class="ed" contenteditable="true" data-testid="chat-input">How can I help you today?</div></fieldset>
<div class="tools"><span>+</span><span>Fable 5.2 High</span></div></div></main>
<script>document.cookie='lastActiveOrg=${ORG}; path=/';</script></body></html>`;

const cgLink = (href, text) => `<div><a href="${href}" style="display:block;padding:8px 10px;color:inherit;text-decoration:none">${text}</a></div>`;
const chatgpt = `<!doctype html><html><head><title>Old Port launch plan - ChatGPT</title><style>
body { margin: 0; background: #000; color: #ECECEC; font-family: system-ui, sans-serif; font-size: 14px; display: flex; height: 100vh; }
aside { width: 300px; background: #0d0d0d; height: 100vh; padding: 8px; box-sizing: border-box; }
main { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; padding-bottom: 30px; }
.composer { width: 760px; border-radius: 39px; background: #1b1b1b; box-shadow: rgba(255,255,255,.2) 0 0 1px 0; display: flex; flex-direction: column; box-sizing: border-box; }
.grid { display: grid; grid-template-columns: 36px 1fr 170px; align-items: center; height: 52px; padding: 0 16px; }
.pm { flex: 1; outline: none; }
</style></head><body>
<aside><nav aria-label="Chat history"><div class="menu"><div><button style="all:unset;display:block;padding:8px 10px">New chat</button></div>${cgLink('/images', 'Images')}<div><button style="all:unset;display:block;padding:8px 10px">Library</button></div><div><button style="all:unset;display:block;padding:8px 10px">More</button></div></div>
<div style="color:#888;padding:16px 10px 6px">Recents</div>${cgLink('/c/6b262bc8-56c4-83eb-a44e-2f7b85217557', 'Old Port launch plan')}${cgLink('/c/6b2541de-5280-83eb-8cad-1a7a307b0e8a', 'oldport.ae hero copy')}</nav></aside>
<main><div style="width:760px;flex:1;padding-top:80px">
<div data-user-message-bubble="true"><div class="whitespace-pre-wrap">Write three LinkedIn posts for the Old Port Solutions launch.</div></div>
<div data-response-body="c23f82d7"><p>${'Old Port Solutions helps brands across the UAE with strategy, design and media. '.repeat(10)}</p></div></div>
<script>setTimeout(() => fetch('/backend-api/conversation/init', { method: 'POST', body: '{}' }), 300);</script><div class="composer"><div class="grid"><span>+</span><div class="ProseMirror pm" contenteditable="true" role="textbox" aria-label="Ask ChatGPT"></div><span>Think</span></div></div></main></body></html>`;

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpd-')), {
    headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1440, height: 820 },
  });
  await ctx.route('https://chatgpt.com/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/backend-api/conversation/init') {
      const at = (h) => new Date(Date.now() + h * 3600e3).toISOString();
      return route.fulfill({ json: { blocked_features: [], model_limits: [], limits_progress: [
        { feature_name: 'deep_research', remaining: 5, reset_after: at(720) }, { feature_name: 'file_upload', remaining: 2, reset_after: at(20) },
        { feature_name: 'paste_text_to_file', remaining: 3, reset_after: at(20) }, { feature_name: 'image_gen', remaining: 1, reset_after: at(20) },
        { feature_name: 'reason', remaining: 4, reset_after: at(0.8) }] } });
    }
    if (u.pathname.startsWith('/backend-api/')) return route.fulfill({ json: {} });
    return route.fulfill({ contentType: 'text/html', body: chatgpt });
  });
  await ctx.route('https://claude.ai/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/api/organizations') return route.fulfill({ json: [{ uuid: ORG, name: 'Old Port Solutions', capabilities: ['chat', 'claude_max'], rate_limit_tier: 'default_claude_max_20x' }] });
    if (u.pathname === `/api/organizations/${ORG}/usage`) return route.fulfill({ json: usage });
    if (u.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: 'text/html', body: page });
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  await new Promise((r) => setTimeout(r, 1500));
  // Long-chat warnings at 50,000 tokens for this test
  const setup = await ctx.newPage();
  await setup.goto(`chrome-extension://${id}/src/options/options.html`);
  await setup.waitForTimeout(800);
  const s0 = await setup.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:state' }).then((x) => x.settings));
  await setup.evaluate((sv) => chrome.runtime.sendMessage({ type: 'ui:set-settings', settings: { ...sv, notify: { ...sv.notify, longChat: { on: true, at: 50000 } } } }), s0);
  await setup.close();
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('https://claude.ai/chat/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  await p.waitForTimeout(5000);
  const tags = await p.evaluate(() => ({
    bar: !!document.querySelector('.box tokenpulse-bar'),
    side: document.querySelector('tokenpulse-side')?.previousElementSibling?.className || null,
    top: !!document.querySelector('tokenpulse-top'),
  }));
  console.log('docks', JSON.stringify(tags), 'errors', errs.join(' | ') || 'none');
  await p.screenshot({ path: `${OUT}/claude-docks.png` });
  // Open the top bar's details
  const chipBox = await p.evaluate(() => { const r = document.querySelector('tokenpulse-top').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 14 }; });
  await p.mouse.click(chipBox.x, chipBox.y);
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/claude-top-open.png`, clip: { x: 420, y: 0, width: 880, height: 640 } });
  await p.mouse.click(chipBox.x, chipBox.y);
  const fired = await sw.evaluate(async () => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    return new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get('fired'); q.onsuccess = () => r(Object.keys(q.result || {}).filter((k) => k.startsWith('longchat'))); });
  });
  console.log('long chat notifications', fired.join(', ') || 'none');
  const box = await p.locator('.box').boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height - 12);
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${OUT}/claude-bar-hover.png`, clip: { x: box.x - 20, y: box.y - 10, width: box.width + 40, height: box.height + 30 } });
  await p.screenshot({ path: `${OUT}/claude-side.png`, clip: { x: 0, y: 0, width: 290, height: 560 } });
  // Fold the section down to its heading, then check the choice is kept after a reload
  await p.mouse.click(60, 216);
  await p.waitForTimeout(1200);
  await p.screenshot({ path: `${OUT}/claude-side-folded.png`, clip: { x: 0, y: 0, width: 290, height: 320 } });
  await p.reload();
  await p.waitForTimeout(4000);
  const kept = await sw.evaluate(async () => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    return new Promise((r) => { const g = db.transaction('kv').objectStore('kv').get('settings'); g.onsuccess = () => r(g.result.pill.sideCollapsed); });
  });
  console.log('folded state kept', kept);
  await p.screenshot({ path: `${OUT}/claude-side-folded-reload.png`, clip: { x: 0, y: 0, width: 290, height: 320 } });
  await p.mouse.click(60, 216);
  await p.waitForTimeout(1200);

  // Floating pill instead of the bar
  const opt = await ctx.newPage();
  await opt.goto(`chrome-extension://${id}/src/options/options.html`);
  await opt.waitForTimeout(800);
  const s = await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:state' }).then((x) => x.settings));
  await opt.evaluate((sv) => chrome.runtime.sendMessage({ type: 'ui:set-settings', settings: { ...sv, pill: { ...sv.pill, placement: 'floating' } } }), s);
  await opt.locator('#pill').scrollIntoViewIfNeeded();
  await opt.screenshot({ path: `${OUT}/settings-on-page.png` });
  await p.bringToFront();
  await p.waitForTimeout(2500);
  const bar2 = await p.evaluate(() => !!document.querySelector('tokenpulse-bar'));
  console.log('bar removed in floating mode', !bar2);
  await p.screenshot({ path: `${OUT}/claude-floating.png`, clip: { x: 640, y: 640, width: 800, height: 180 } });
  const pb = await p.evaluate(() => { const h = document.querySelector('tokenpulse-pill'); return h ? null : null; });
  await p.mouse.move(1180, 690);
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${OUT}/claude-floating-hover.png`, clip: { x: 640, y: 640, width: 800, height: 180 } });
  // ChatGPT with its December 2026 markup
  await opt.evaluate((sv) => chrome.runtime.sendMessage({ type: 'ui:set-settings', settings: { ...sv, pill: { ...sv.pill, placement: 'composer' } } }), s);
  const g = await ctx.newPage();
  const gerr = [];
  g.on('pageerror', (e) => gerr.push(e.message));
  await g.goto('https://chatgpt.com/c/6b262bc8-56c4-83eb-a44e-2f7b85217557');
  await g.waitForTimeout(6000);
  const gstate = await g.evaluate(() => ({
    barAfterComposer: document.querySelector('.composer')?.nextElementSibling?.tagName === 'TOKENPULSE-BAR',
    composerHeight: Math.round(document.querySelector('.composer').getBoundingClientRect().height),
    sideAfterMenu: document.querySelector('tokenpulse-side')?.previousElementSibling?.className === 'menu',
    top: !!document.querySelector('tokenpulse-top'),
  }));
  const reading = await sw.evaluate(async () => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    return new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get('reading'); q.onsuccess = () => r(q.result?.chatgpt); });
  });
  console.log('chatgpt', JSON.stringify(gstate), 'messages found', reading?.found, 'errors', gerr.join(' | ') || 'none');
  await g.screenshot({ path: `${OUT}/chatgpt-docks.png` });
  // Quick options in the left panel
  const sideBox = await g.evaluate(() => { const r = document.querySelector('tokenpulse-side').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width }; });
  await g.mouse.click(sideBox.x + sideBox.w - 22, sideBox.y + 19);
  await g.waitForTimeout(500);
  await g.screenshot({ path: `${OUT}/chatgpt-quick.png`, clip: { x: 0, y: 0, width: 320, height: 460 } });
  // Off keeps the section and its options
  const offBtn = await g.evaluate(() => null);
  const sideNow = await g.evaluate(() => { const r = document.querySelector('tokenpulse-side').getBoundingClientRect(); return { x: r.x, y: r.y }; });
  await g.mouse.click(sideNow.x + 238, sideNow.y + 72);
  await g.waitForTimeout(1500);
  const afterOff = await g.evaluate(() => ({ side: !!document.querySelector('tokenpulse-side'), bar: !!document.querySelector('tokenpulse-bar'), top: !!document.querySelector('tokenpulse-top') }));
  console.log('after Off', JSON.stringify(afterOff));
  await g.screenshot({ path: `${OUT}/chatgpt-off.png`, clip: { x: 0, y: 0, width: 320, height: 460 } });
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
