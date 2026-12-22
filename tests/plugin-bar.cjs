// One TokenPulse bar on claude.ai: the plugin's steps aside for the extension's, other plugins' rows
// stay, and the plugin's returns when the extension's is off. Usage: node tests/plugin-bar.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-pluginbar');
execSync(`rm -rf ${EXT} && mkdir ${EXT}`);
for (const n of ['manifest.json', '_locales', 'src', 'vendor', 'fonts', 'icons', 'images']) execSync(`cp -r ${SRC}/${n} ${EXT}/`);
const ORG = '11111111-2222-3333-4444-555555555555';
// The markup claude.ai draws plugin rows with, as seen in December 2026.
const page = `<!doctype html><html><head><title>Old Port launch plan - Claude</title></head><body style="margin:0;height:100vh;display:flex;flex-direction:column;justify-content:flex-end">
<div data-testid="user-message">Plan the Old Port launch.</div>
<div data-composer-block-stack><div id="frame" style="padding:14px 12px"><div role="group" id="site" data-engine-site="AbovePrompt" style="padding:14px"></div></div></div>
<div id="box" style="width:640px;border-radius:20px;background:#30302E;border:1px solid #3d3d3a;padding:14px 16px 10px;box-sizing:border-box"><fieldset style="border:0;margin:0;padding:0"><div style="min-height:48px" contenteditable="true" data-testid="chat-input"></div></fieldset></div>
<script>document.cookie='lastActiveOrg=${ORG}; path=/';
window.addRow=(plugin)=>{const w=document.createElement('div'),h=document.createElement('div');h.dataset.pluginDrawn='AbovePrompt';h.id='row-'+plugin;h.attachShadow({mode:'open'}).innerHTML='<div>'+plugin+' <button data-press-key="details" data-press-plugin="'+plugin+'">Details</button></div>';w.append(h);document.getElementById('site').append(w);};</script></body></html>`;
let failed = 0;
const ok = (name, v) => { if (!v) failed++; console.log(`  ${v ? 'pass' : 'FAIL'}  ${name}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpb-')), { headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1280, height: 800 } });
  await ctx.route('https://claude.ai/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/api/organizations') return route.fulfill({ json: [{ uuid: ORG, name: 'Old Port Solutions', capabilities: ['chat', 'claude_pro'] }] });
    if (u.pathname.endsWith('/usage')) return route.fulfill({ json: { limits: [{ kind: 'session', percent: 40, resets_at: new Date(Date.now() + 36e5).toISOString() }] } });
    return u.pathname.startsWith('/api/') ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'text/html', body: page });
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  await wait(1500);
  const d = await ctx.newPage();
  await d.goto(`chrome-extension://${id}/src/options/options.html`);
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('https://claude.ai/chat/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  await wait(4000);
  const seen = (sel) => p.locator(sel).evaluate((n) => n.getClientRects().length > 0);
  const own = () => p.evaluate(() => document.querySelectorAll('tokenpulse-bar').length);
  ok('The extension shows its bar', (await own()) === 1);
  await p.evaluate(() => addRow('tokenpulse'));
  await wait(2500);
  ok('The plugin bar steps aside, frame included', !(await seen('#site')) && !(await seen('#frame')));
  await p.evaluate(() => addRow('other'));
  await wait(2500);
  ok("Another plugin's row stays", await seen('#row-other'));
  ok('while TokenPulse\'s stays hidden', !(await seen('#row-tokenpulse')));
  const setShow = (show) => d.evaluate(async (v) => { const s = await chrome.runtime.sendMessage({ type: 'ui:settings' }); const cur = s.settings || s; cur.pill.show = v; await chrome.runtime.sendMessage({ type: 'ui:set-settings', settings: cur }); }, show);
  await setShow(false); await wait(3000);
  ok("With the extension's bar off, the plugin's returns", (await own()) === 0 && await seen('#row-tokenpulse'));
  await setShow(true); await wait(3000);
  ok('and steps aside again when it is on', !(await seen('#row-tokenpulse')) && await seen('#row-other'));
  await d.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:disable', provider: 'claude' })); await wait(1500);
  ok('Turning Claude off gives the plugin bar back', await seen('#row-tokenpulse'));
  ok('No page errors', !errs.length);
  await ctx.close();
  console.log(failed ? `\n${failed} failed` : '\nAll passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
