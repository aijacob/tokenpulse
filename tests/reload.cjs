// A bar left on the page by an earlier copy of the script must not show next to the live one.
// Usage: node tests/reload.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-reload');
execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);
const man = JSON.parse(fs.readFileSync(`${EXT}/manifest.json`));
man.host_permissions = [...(man.host_permissions || []), ...(man.optional_host_permissions || [])];
fs.writeFileSync(`${EXT}/manifest.json`, JSON.stringify(man));

const ORG = '11111111-2222-3333-4444-555555555555';
const usage = { limits: [{ kind: 'session', percent: 54, resets_at: new Date(Date.now() + 18 * 60e3).toISOString() }, { kind: 'weekly_all', percent: 2, resets_at: new Date(Date.now() + 6 * 86400e3).toISOString() }] };
const page = `<!doctype html><html><head><title>Old Port plan - Claude</title><style>
body { margin: 0; background: #262624; color: #eee; font-family: system-ui; display: flex; height: 100vh; align-items: center; justify-content: center; }
.box { width: 640px; border-radius: 20px; background: #30302E; border: 1px solid #3d3d3a; padding: 14px 16px 10px; box-sizing: border-box; }
.ed { min-height: 48px; outline: none; }
</style></head><body><div class="box"><fieldset style="border:0;margin:0;padding:0"><div class="ed" contenteditable="true" data-testid="chat-input"></div></fieldset></div>
<script>document.cookie='lastActiveOrg=${ORG}; path=/';</script></body></html>`;

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpr-')), {
    headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1280, height: 800 },
  });
  await ctx.route('https://claude.ai/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/api/organizations') return route.fulfill({ json: [{ uuid: ORG, name: 'Old Port Solutions', capabilities: ['chat', 'claude_pro'] }] });
    if (u.pathname === `/api/organizations/${ORG}/usage`) return route.fulfill({ json: usage });
    if (u.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: 'text/html', body: page });
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  await new Promise((r) => setTimeout(r, 1500));
  const p = await ctx.newPage();
  await p.goto('https://claude.ai/new');
  await p.waitForTimeout(4000);
  const count = () => p.evaluate(() => ({ bar: document.querySelectorAll('tokenpulse-bar').length, pill: document.querySelectorAll('tokenpulse-pill').length, top: document.querySelectorAll('tokenpulse-top').length }));
  console.log('live copy', JSON.stringify(await count()));
  // A box left behind by an earlier copy of the script (what an extension update leaves on the page).
  await p.evaluate(() => { const b = document.createElement('tokenpulse-bar'); b.textContent = 'old copy'; document.querySelector('.box').append(b); });
  await p.waitForTimeout(2500);
  const shown = await p.evaluate(() => [...document.querySelectorAll('tokenpulse-bar')].filter((n) => getComputedStyle(n).display !== 'none').length);
  console.log('bars showing with a leftover on the page', shown);
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
