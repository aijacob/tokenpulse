// Languages: the panel, dashboard and settings in Arabic (right to left) and Japanese, and the
// docks on a chat site in Arabic. Checks that nothing spills out of the window and that no
// English is left on the pages, and saves screenshots to look at.
// Usage: node tests/rtl.cjs <out-dir>
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-rtl');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'tp-rtl-shots');
fs.mkdirSync(OUT, { recursive: true });
execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);
const man = JSON.parse(fs.readFileSync(`${EXT}/manifest.json`));
man.host_permissions = [...(man.host_permissions || []), ...(man.optional_host_permissions || [])];
fs.writeFileSync(`${EXT}/manifest.json`, JSON.stringify(man));
const cs = `${EXT}/src/content/content.js`;
fs.writeFileSync(cs, fs.readFileSync(cs, 'utf8').replaceAll("attachShadow({ mode: 'closed' })", "attachShadow({ mode: 'open' })"));

const KCHAT = '19e9852c-9fc2-8543-8000-000026aada1e';
const kimi = `<!doctype html><html><head><title>Old Port brand voice - Kimi</title><style>
body { margin: 0; background: #0f0f10; color: #eee; font-family: system-ui; display: flex; height: 100vh; }
main { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; padding-bottom: 40px; }
.message-list { width: 720px; }
.chat-input { width: 720px; border-radius: 24px; background: #1c1c1e; padding: 14px 18px; box-sizing: border-box; }
.chat-input-editor { min-height: 48px; outline: none; }
aside { width: 260px; height: 100vh; background: #151517; }
</style></head><body><aside class="next-sidebar"><section class="next-sidebar__section"><a href="/mykimi">My Kimi</a><br><a href="/plugins">Plugins</a></section>
<section class="next-sidebar-section">Chats<br><a href="/chat/${KCHAT}">Old Port brand voice</a></section></aside><main><div class="message-list">
<div class="segment segment-user"><div class="user-content">Write three taglines for Old Port Solutions.</div></div>
<div class="segment segment-assistant"><div class="markdown-container">Strategy that ships. Brands built in the UAE. From idea to harbour.</div></div></div>
<div class="chat-editor-content"><div class="chat-input"><div class="chat-input-editor" contenteditable="true" role="textbox" data-lexical-editor="true"></div></div></div></main></body></html>`;

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpr-')), {
    headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1440, height: 900 },
  });
  await ctx.route('https://www.kimi.ai/**', (route) => route.fulfill({ contentType: 'text/html', body: kimi }));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  await new Promise((r) => setTimeout(r, 1500));
  const errs = [];
  const setup = await ctx.newPage();
  setup.on('pageerror', (e) => errs.push(e.message));
  await setup.goto(`chrome-extension://${id}/src/options/options.html`);
  const s0 = await setup.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:state' }).then((x) => x.settings));
  const set = (language) => setup.evaluate(([sv, l]) => chrome.runtime.sendMessage({ type: 'ui:set-settings', settings: { ...sv, language: l, providers: { ...sv.providers, kimi: { ...(sv.providers?.kimi || {}), enabled: true } } } }), [s0, language]);

  // English words that should not be left on a translated page (names like Claude stay).
  const leftovers = (page) => page.evaluate(() => {
    const out = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const keep = /^(TokenPulse|Claude( Code)?|ChatGPT|Codex|Gemini( CLI)?|Grok|DeepSeek|Le Chat|Mistral|Copilot|Perplexity|Kimi|Cursor|Moonshot AI|xAI|OpenAI|Google|Anthropic|Microsoft|SpaceX.*|API|USD|AED|CSV|JSON|PowerShell|Node\.js|GitHub|o200k|[\d\s.,:%$~+\-–/()·kKMh]+|[A-Z]{3})$/;
    while (w.nextNode()) {
      const t = w.currentNode.textContent.trim();
      const el = w.currentNode.parentElement;
      if (!t || !el || el.closest('script,style,code,pre,[hidden],option') || !el.getClientRects().length) continue;
      if (/[A-Za-z]{3,}/.test(t) && !keep.test(t) && !/[^\x00-\x7F]/.test(t)) out.push(t.slice(0, 60));
    }
    return [...new Set(out)].slice(0, 12);
  });
  const spill = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

  for (const lang of ['ar', 'ja']) {
    await set(lang);
    await new Promise((r) => setTimeout(r, 600));
    for (const [name, url, size] of [['panel', 'src/ui/panel.html', { width: 380, height: 600 }], ['dashboard', 'src/dashboard/dashboard.html', { width: 1280, height: 900 }], ['options', 'src/options/options.html', { width: 1100, height: 900 }]]) {
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errs.push(`${lang} ${name}: ${e.message}`));
      await p.setViewportSize(size);
      await p.goto(`chrome-extension://${id}/${url}`);
      await p.waitForTimeout(1500);
      const dir = await p.evaluate(() => [document.documentElement.lang, document.documentElement.dir]);
      console.log(lang, name, 'lang/dir', dir.join('/'), 'spills', await spill(p), 'english left', JSON.stringify(await leftovers(p)));
      await p.screenshot({ path: `${OUT}/${lang}-${name}.png`, fullPage: name !== 'panel' });
      await p.close();
    }
  }

  // The docks on a chat site, in Arabic
  await set('ar');
  await new Promise((r) => setTimeout(r, 600));
  const k = await ctx.newPage();
  k.on('pageerror', (e) => errs.push(`kimi: ${e.message}`));
  await k.goto(`https://www.kimi.ai/chat/${KCHAT}`);
  await k.waitForTimeout(4000);
  for (const tag of ['tokenpulse-bar', 'tokenpulse-side', 'tokenpulse-top', 'tokenpulse-pill']) {
    const info = await k.evaluate((t) => {
      const h = document.querySelector(t);
      if (!h || !h.shadowRoot) return null;
      const wrap = h.shadowRoot.querySelector('[dir]') || h.shadowRoot.firstElementChild;
      const r = h.getBoundingClientRect();
      const over = [...h.shadowRoot.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0).length;
      return { dir: wrap?.getAttribute('dir'), text: h.shadowRoot.textContent.replace(/\s+/g, ' ').trim().slice(0, 70), w: Math.round(r.width), over };
    }, tag);
    console.log('ar', tag, JSON.stringify(info));
  }
  await k.screenshot({ path: `${OUT}/ar-kimi.png` });
  const side = k.locator('tokenpulse-side');
  if (await side.count()) {
    await side.locator('button.icon').last().click();
    await k.waitForTimeout(300);
    const segs = await side.locator('.seg button').evaluateAll((bs) => bs.map((b) => b.scrollWidth <= b.clientWidth + 1));
    console.log('ar side options fit', segs.every(Boolean), segs.length);
    await side.screenshot({ path: `${OUT}/ar-side.png` });
  }
  const top = k.locator('tokenpulse-top');
  if (await top.count()) {
    await top.locator('.chip').click();
    await k.waitForTimeout(400);
    await k.screenshot({ path: `${OUT}/ar-kimi-top.png` });
  }
  console.log('errors', errs.length ? errs : 'none');
  await ctx.close();
})();
