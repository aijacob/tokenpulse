// A fresh install has every AI on with no clicks, using the real manifest (no test-only grants).
// Turning one off stops it at once and is stored (IndexedDB, so it survives restarts), and turning it
// back on works without a permission prompt.
// Usage: node tests/defaults.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-defaults');
execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);

const page = '<!doctype html><title>Old Port plan - Claude</title><body style="margin:0;font-family:system-ui"><nav style="width:260px;height:100vh;float:left"><a href="/new">New chat</a></nav><main><div data-testid="user-message">Plan the Old Port launch</div><div class="font-claude-response">Here is a plan.</div><fieldset><div contenteditable="true" class="ProseMirror"></div></fieldset></main></body>';

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpd-')), {
    headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1280, height: 800 },
  });
  await ctx.route('https://claude.ai/**', (r) => (r.request().url().includes('/api/') ? r.fulfill({ status: 404, body: '' }) : r.fulfill({ contentType: 'text/html', body: page })));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  await new Promise((r) => setTimeout(r, 2500));
  const errs = [];
  const opt = ctx.pages().find((p) => p.url().includes('options.html')) || await ctx.newPage();
  opt.on('pageerror', (e) => errs.push(e.message));
  if (!opt.url().includes('options.html')) await opt.goto(`chrome-extension://${id}/src/options/options.html`);
  const state = () => opt.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:state' }));
  const ids = ['claude', 'chatgpt', 'gemini', 'grok', 'perplexity', 'deepseek', 'mistral', 'copilot', 'kimi', 'cursor'];
  let st = await state();
  console.log('welcome page opened', opt.url().endsWith('#welcome'));
  console.log('all on at install', ids.every((p) => st.enabled.includes(p)), st.enabled.length);
  const reg = async () => (await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts())).map((s) => s.id).sort();
  console.log('scripts registered', (await reg()).join(' '));

  const c = await ctx.newPage();
  c.on('pageerror', (e) => errs.push(e.message));
  await c.goto('https://claude.ai/chat/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  await c.waitForTimeout(3000);
  console.log('claude docks without any setup', await c.locator('tokenpulse-bar, tokenpulse-pill, tokenpulse-side, tokenpulse-top').count() > 0);

  // Off: stops at once, and the choice is stored
  await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:disable', provider: 'gemini' }));
  st = await state();
  console.log('gemini off', !st.enabled.includes('gemini'), 'scripts gone', !(await reg()).includes('tp-gemini'));
  const stored = await sw.evaluate(async () => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    return new Promise((r) => { const g = db.transaction('kv').objectStore('kv').get('sites:off'); g.onsuccess = () => r(g.result); });
  });
  console.log('off choice stored for restarts', JSON.stringify(stored));
  const o2 = await ctx.newPage();
  o2.on('pageerror', (e) => errs.push(e.message));
  await o2.goto(`chrome-extension://${id}/src/options/options.html`);

  // On again from the switch: no permission prompt needed
  await o2.waitForTimeout(800);
  const row = o2.locator('.site', { hasText: 'Gemini' });
  await row.locator('button.switch').click();
  await o2.waitForTimeout(1500);
  st = await o2.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:state' }));
  console.log('gemini on again', st.enabled.includes('gemini'), 'scripts back', (await reg()).includes('tp-gemini'));
  console.log('errors', errs.length ? errs : 'none');
  await ctx.close();
})();
