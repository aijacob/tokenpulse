const { chromium } = require('playwright');
const fs = require('fs'); const os = require('os'); const path = require('path'); const { execSync } = require('child_process');
// Checks that the pill takes a site's dark colours, then follows it to light. Usage: node tests/site-theme.cjs <out-dir>
const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-site'); execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);
const man = JSON.parse(fs.readFileSync(`${EXT}/manifest.json`)); man.host_permissions = [...(man.host_permissions || []), ...(man.optional_host_permissions || [])]; fs.writeFileSync(`${EXT}/manifest.json`, JSON.stringify(man));
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const page = (theme) => `<!doctype html><html class="${theme}"><head><title>Old Port launch plan - ChatGPT</title><style>
html.dark body { background: #212121; color: #ECECEC; font-family: Georgia, serif; }
html.light body { background: #FFFFFF; color: #0D0D0D; font-family: Georgia, serif; }
main { max-width: 720px; margin: 40px auto; padding: 0 20px; } .bubble { background: rgba(127,127,127,.15); border-radius: 18px; padding: 10px 14px; }
</style></head><body><main id="thread">
<div data-message-author-role="user"><div class="whitespace-pre-wrap bubble">Plan the Old Port Solutions launch week</div></div>
<div data-message-author-role="assistant"><div class="markdown">${'Old Port Solutions launch week covers the website, three LinkedIn posts and a short video for oldport.ae. '.repeat(10)}</div></div>
</main><button id="t" onclick="document.documentElement.className = document.documentElement.className === 'dark' ? 'light' : 'dark'">Toggle</button></body></html>`;
(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'ps-')), { headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1280, height: 820 } });
  await ctx.route('https://chatgpt.com/**', (r) => r.request().url().includes('/backend-api/') ? r.fulfill({ json: {} }) : r.fulfill({ contentType: 'text/html', body: page('dark') }));
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  await new Promise((r) => setTimeout(r, 2000));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  await p.goto('https://chatgpt.com/c/6761b0a2-0000-8000-aaaa-0123456789ab');
  await p.waitForTimeout(7000);
  await p.screenshot({ path: `${OUT}/site-dark.png`, clip: { x: 520, y: 620, width: 760, height: 200 } });
  await p.click('#t');
  await p.waitForTimeout(1200);
  await p.screenshot({ path: `${OUT}/site-light.png`, clip: { x: 520, y: 620, width: 760, height: 200 } });
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
