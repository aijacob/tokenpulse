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
man.host_permissions = man.optional_host_permissions;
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
<h4>Starred</h4>${link('/chat/aaaaaaaa-0000-0000-0000-000000000001', 'Old Port company profile')}${link('/chat/aaaaaaaa-0000-0000-0000-000000000002', 'oldport.ae site fixes')}</nav>
<main><h1 style="font-family:Georgia,serif;font-weight:400">What's cooking, Athul?</h1>
<div class="box"><fieldset style="border:0;margin:0;padding:0"><div class="ed" contenteditable="true" data-testid="chat-input">How can I help you today?</div></fieldset>
<div class="tools"><span>+</span><span>Fable 5.2 High</span></div></div></main>
<script>document.cookie='lastActiveOrg=${ORG}; path=/';</script></body></html>`;

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpd-')), {
    headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1440, height: 820 },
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
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('https://claude.ai/new');
  await p.waitForTimeout(5000);
  const tags = await p.evaluate(() => ({
    bar: !!document.querySelector('.box tokenpulse-bar'),
    side: document.querySelector('tokenpulse-side')?.previousElementSibling?.className || null,
    pillHidden: true,
  }));
  console.log('docks', JSON.stringify(tags), 'errors', errs.join(' | ') || 'none');
  await p.screenshot({ path: `${OUT}/claude-docks.png` });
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
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
