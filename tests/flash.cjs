// No second bar, not even for a moment. Watches every frame while claude.ai loads slowly, rebuilds its
// message box and redraws the plugin's row. Usage: node tests/flash.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = process.env.TP_SRC || path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-flash');
execSync(`rm -rf ${EXT} && mkdir ${EXT}`);
for (const n of ['manifest.json', '_locales', 'src', 'vendor', 'fonts', 'icons', 'images']) execSync(`cp -r ${SRC}/${n} ${EXT}/`);
// The pill's box is in a closed shadow root; opening it here lets the test see when it is drawn.
const content = path.join(EXT, 'src/content/content.js');
fs.writeFileSync(content, fs.readFileSync(content, 'utf8').replace(/attachShadow\(\{ mode: 'closed' \}\)/g, "attachShadow({ mode: 'open' })"));

const ORG = '11111111-2222-3333-4444-555555555555';
const page = `<!doctype html><html><head><title>Old Port launch plan - Claude</title></head><body style="margin:0;height:100vh;display:flex;flex-direction:column;justify-content:flex-end;background:#262624;color:#eee">
<div data-testid="user-message">Plan the Old Port launch.</div>
<div data-composer-block-stack id="stack"></div><div id="slot"></div>
<script>document.cookie='lastActiveOrg=${ORG}; path=/';
window.seen={pill:0,plugin:0,both:0,frames:0};
const drawn=(n)=>!!n&&n.getBoundingClientRect().height>0;
(function look(){ // after layout, once a frame: what the person would see
  const pill=drawn(document.querySelector('tokenpulse-pill')?.shadowRoot?.querySelector('.p')), plugin=drawn(document.querySelector('#row')), bar=drawn(document.querySelector('tokenpulse-bar'));
  seen.frames++; if(pill)seen.pill++; if(plugin)seen.plugin++; if(pill+plugin+bar>1)seen.both++; requestAnimationFrame(look);
})();
window.reset=()=>Object.assign(seen,{pill:0,plugin:0,both:0,frames:0});
window.addBox=()=>{document.getElementById('slot').innerHTML='<div id="box" style="width:640px;border-radius:20px;background:#30302E;border:1px solid #3d3d3a;padding:14px 16px 10px;box-sizing:border-box"><fieldset style="border:0;margin:0;padding:0"><div style="min-height:48px" contenteditable="true" data-testid="chat-input"></div></fieldset></div>';};
window.dropBox=()=>{document.getElementById('slot').replaceChildren();};
// The row goes in empty and its button is drawn a moment later, the way the page does it.
window.addRow=()=>{const f=document.createElement('div');f.innerHTML='<div role="group" data-engine-site="AbovePrompt"><div><div id="row" data-plugin-drawn="AbovePrompt"></div></div></div>';const r=f.querySelector('#row').attachShadow({mode:'open'});document.getElementById('stack').replaceChildren(f);
  setTimeout(()=>{r.innerHTML='<div>Session 40% <button data-press-plugin="tokenpulse">Details</button></div>';},20);};
</script></body></html>`;
let failed = 0;
const ok = (name, v, extra = '') => { if (!v) failed++; console.log(`  ${v ? 'pass' : 'FAIL'}  ${name}${v ? '' : ` ${extra}`}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpf-')), { headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1280, height: 800 } });
  await ctx.route('https://claude.ai/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/api/organizations') return route.fulfill({ json: [{ uuid: ORG, name: 'Old Port Solutions', capabilities: ['chat', 'claude_pro'] }] });
    if (u.pathname.endsWith('/usage')) return route.fulfill({ json: { limits: [{ kind: 'session', percent: 40, resets_at: new Date(Date.now() + 36e5).toISOString() }] } });
    return u.pathname.startsWith('/api/') ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'text/html', body: page });
  });
  if (!ctx.serviceWorkers().length) await ctx.waitForEvent('serviceworker');
  await wait(1500);
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const seen = () => p.evaluate(() => ({ ...window.seen }));
  const bars = () => p.evaluate(() => document.querySelectorAll('tokenpulse-bar').length);

  await p.goto('https://claude.ai/chat/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  await p.evaluate(() => addRow());
  await wait(3000);                       // a slow page: no message box for three seconds
  await p.evaluate(() => addBox());
  await wait(2500);
  let s = await seen();
  ok('Slow load: one bar in the end', (await bars()) === 1);
  ok('Slow load: the pill never shows', s.pill === 0, `(${s.pill} of ${s.frames} frames)`);
  ok("Slow load: the plugin's bar never shows", s.plugin === 0, `(${s.plugin} of ${s.frames} frames)`);

  for (const gap of [0, 300, 1700, 3000]) {
    await p.evaluate(() => { reset(); dropBox(); });
    await wait(gap);
    await p.evaluate(() => addBox());
    await wait(2200);
    s = await seen();
    ok(`Message box rebuilt after ${gap} ms: no pill, bar is back`, s.pill === 0 && (await bars()) === 1, `(pill in ${s.pill} of ${s.frames} frames)`);
  }
  await p.evaluate(async () => { reset(); for (let i = 0; i < 6; i++) { addRow(); await new Promise((r) => setTimeout(r, 350)); } });
  await wait(300);
  s = await seen();
  ok("The plugin's row redrawn six times: never seen", s.plugin === 0, `(${s.plugin} of ${s.frames} frames)`);
  ok('and never two at once', s.both === 0, `(${s.both} frames)`);

  await p.evaluate(() => { reset(); dropBox(); });
  await wait(11000);
  ok('With no message box for good, the pill still takes over', (await seen()).pill > 0);
  await p.evaluate(() => addBox());
  await wait(1000);
  await p.evaluate(() => reset());
  await wait(500);
  ok('and leaves as soon as the box is back', (await seen()).pill === 0 && (await bars()) === 1);
  ok('No page errors', !errs.length, errs.join('; '));
  await ctx.close();
  console.log(failed ? `\n${failed} failed` : '\nAll passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
