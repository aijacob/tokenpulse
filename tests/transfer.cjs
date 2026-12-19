// Checks moving a chat to another AI: from the top meter on the page, from the dashboard, and the
// hand-off file, with the Claude account at its limit. Usage: node tests/transfer.cjs <out-dir>
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-transfer');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'tp-transfer-shots');
fs.mkdirSync(OUT, { recursive: true });
execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);
const man = JSON.parse(fs.readFileSync(`${EXT}/manifest.json`));
man.host_permissions = [...(man.host_permissions || []), ...(man.optional_host_permissions || [])];
fs.writeFileSync(`${EXT}/manifest.json`, JSON.stringify(man));
const cs = `${EXT}/src/content/content.js`;
fs.writeFileSync(cs, fs.readFileSync(cs, 'utf8').replaceAll("attachShadow({ mode: 'closed' })", "attachShadow({ mode: 'open' })"));

const ORG = '11111111-2222-3333-4444-555555555555';
const CHAT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const now = Date.now();
// Out of usage: the session is used up.
const usage = { limits: [{ kind: 'session', percent: 100, resets_at: new Date(now + 2 * 3600e3).toISOString() }, { kind: 'weekly_all', percent: 64, resets_at: new Date(now + 3 * 86400e3).toISOString() }] };
const brief = 'Old Port Solutions positions itself as the strategy partner for UAE brands, with design and media under one roof. ';
const claudePage = `<!doctype html><html><head><title>Old Port launch plan - Claude</title><style>
body { margin: 0; background: #262624; color: #F5F4EF; font-family: system-ui, sans-serif; display: flex; height: 100vh; }
main { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.box { width: 640px; border-radius: 20px; background: #30302E; border: 1px solid #3d3d3a; padding: 14px 16px 10px; box-sizing: border-box; }
.ed { min-height: 48px; outline: none; }
</style></head><body><main><div style="width:640px;max-height:300px;overflow:hidden">
<div data-testid="user-message">Plan the Old Port Solutions launch week for oldport.ae.</div>
<div class="font-claude-response">${'Day one: the website goes live. '.repeat(30)}</div>
<div data-testid="user-message">Now expand every post into a full brief.</div>
<div class="font-claude-response">Brief: ${brief.repeat(900)}</div>
<div data-testid="user-message">Shorten the video brief.</div>
<div class="font-claude-response">Video brief, short version: 30 seconds, the Old Port studio at night, three cuts.</div></div>
<div class="box"><fieldset style="border:0;margin:0;padding:0"><div class="ed" contenteditable="true" data-testid="chat-input"></div></fieldset></div></main>
<script>document.cookie='lastActiveOrg=${ORG}; path=/';</script></body></html>`;
const chatgptPage = `<!doctype html><html><head><title>ChatGPT</title><style>
body { margin: 0; background: #000; color: #eee; font-family: system-ui; display: flex; height: 100vh; align-items: center; justify-content: center; }
.composer { width: 760px; border-radius: 39px; background: #1b1b1b; display: flex; flex-direction: column; }
.grid { display: grid; grid-template-columns: 36px 1fr 170px; align-items: center; min-height: 52px; padding: 0 16px; }
.pm { outline: none; max-height: 300px; overflow: auto; }
</style></head><body><div class="composer"><div class="grid"><span>+</span><div class="ProseMirror pm" id="prompt-textarea" contenteditable="true" role="textbox"></div><span>Think</span></div></div></body></html>`;

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpt-')), {
    headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1440, height: 900 }, acceptDownloads: true,
  });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://claude.ai' });
  await ctx.route('https://claude.ai/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/api/organizations') return route.fulfill({ json: [{ uuid: ORG, name: 'Old Port Solutions', capabilities: ['chat', 'claude_pro'] }] });
    if (u.pathname === `/api/organizations/${ORG}/usage`) return route.fulfill({ json: usage });
    if (u.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: 'text/html', body: claudePage });
  });
  await ctx.route('https://chatgpt.com/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname.startsWith('/backend-api/')) return route.fulfill({ json: {} });
    return route.fulfill({ contentType: 'text/html', body: chatgptPage });
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  await new Promise((r) => setTimeout(r, 1500));

  // The chat as TokenPulse would have stored it from earlier use (counts only, no text).
  await sw.evaluate(async ({ CHAT }) => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    const t = Date.now();
    await new Promise((r) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ [`claude|${CHAT}`]: { provider: 'claude', chatId: CHAT, title: 'Old Port launch plan', in: 900, out: 31000, msgs: 6, context: 31900, first: t - 3600e3, last: t - 60e3 } }, 'tok:chats'); tx.oncomplete = r; });
  }, { CHAT });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(`https://claude.ai/chat/${CHAT}`);
  await p.waitForTimeout(5000);
  const top = p.locator('tokenpulse-top');
  await top.locator('.chip').click();
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${OUT}/card-out-of-usage.png` });

  // Hand-off file, built from the page with the session at 100%
  const dl = p.waitForEvent('download');
  await top.locator('button.act', { hasText: 'Download hand-off file' }).click();
  const file = await (await dl).path();
  const text = fs.readFileSync(file, 'utf8');
  console.log('hand-off file', text.startsWith("I'm bringing over a conversation from Claude") && text.includes('**Me:**') && text.includes('Video brief, short version'), Math.round(text.length / 1000) + 'k chars');

  // Continue in ChatGPT from the page
  const opened = ctx.waitForEvent('page');
  await top.locator('button.act', { hasText: 'ChatGPT' }).click();
  const g = await opened;
  await g.waitForLoadState().catch(() => {});
  // Playwright's mock does not catch the first load of a tab the extension opens, so load it again.
  if (!(await g.locator('#prompt-textarea').count())) await g.reload();
  await g.waitForTimeout(4000);
  const box = await g.locator('#prompt-textarea').innerText();
  console.log('page -> ChatGPT', new URL(g.url()).hostname, box.startsWith("I'm bringing over a conversation from Claude"), box.includes('Video brief, short version'), box.includes('left out to fit'), Math.round(box.length / 1000) + 'k chars');
  await g.screenshot({ path: `${OUT}/chatgpt-prefilled.png` });
  // The text is for that tab only: a second ChatGPT tab gets nothing
  const g2 = await ctx.newPage();
  await g2.goto('https://chatgpt.com/');
  await g2.waitForTimeout(3000);
  console.log('other tab untouched', (await g2.locator('#prompt-textarea').innerText()).trim() === '');
  await g.close(); await g2.close();

  // Round trip: Claude -> ChatGPT to check the last reply -> back to Claude with ChatGPT's answer
  await p.bringToFront();
  if (!(await top.locator('.card').count())) await top.locator('.chip').click();
  await top.locator('select.task').selectOption('check');
  await p.waitForTimeout(300);
  const opened3 = ctx.waitForEvent('page');
  await top.locator('button.act', { hasText: 'ChatGPT' }).click();
  const g4 = await opened3;
  await g4.waitForLoadState().catch(() => {});
  if (!(await g4.locator('#prompt-textarea').count())) await g4.reload();
  await g4.waitForTimeout(3000);
  const asked = await g4.locator('#prompt-textarea').innerText();
  console.log('task in ChatGPT box', asked.includes("Check Claude's last reply for mistakes"));
  // ChatGPT answers (the mock adds a reply to the page)
  await g4.evaluate(() => { document.querySelector('#prompt-textarea').textContent = ''; const r = document.createElement('div'); r.setAttribute('data-message-author-role', 'assistant'); r.textContent = 'One problem: the video brief says 30 seconds but the plan says 45. Use 30 everywhere.'; document.body.prepend(r); });
  await g4.waitForTimeout(3500);
  const backBtn = g4.locator('tokenpulse-bar button.back');
  console.log('back button', await backBtn.innerText().catch(() => 'missing'));
  await backBtn.click();
  await p.waitForTimeout(1500);
  const claudeBox = await p.locator('[data-testid="chat-input"]').innerText();
  console.log('reply back in Claude', claudeBox.startsWith('Here is what ChatGPT said when I asked it to check the last reply') && claudeBox.includes('Use 30 everywhere'));
  console.log('Claude tab in front', await p.evaluate(() => document.visibilityState));
  await p.screenshot({ path: `${OUT}/claude-back.png` });
  await g4.screenshot({ path: `${OUT}/chatgpt-task.png` });
  await p.evaluate(() => { document.querySelector('[data-testid="chat-input"]').textContent = ''; });
  await g4.close();

  // From the dashboard: the chat is listed, then moved to ChatGPT
  const d = await ctx.newPage();
  await d.goto(`chrome-extension://${id}/src/dashboard/dashboard.html`);
  await d.waitForTimeout(2000);
  // Same mock race for the background tab TokenPulse opens to read the chat.
  ctx.on('page', async (pg) => {
    if (!pg.url().includes(`/chat/${CHAT}`) && !(await pg.waitForURL(/\/chat\//, { timeout: 3000 }).then(() => true, () => false))) return;
    await pg.waitForLoadState().catch(() => {});
    if (!(await pg.locator('[data-testid="chat-input"]').count().catch(() => 1))) await pg.reload().catch(() => {});
  });
  const sel = d.locator('select.move').first();
  console.log('dashboard move control', await sel.count());
  const opened2 = ctx.waitForEvent('page', { predicate: (pg) => pg.url().startsWith('https://chatgpt.com') });
  await sel.selectOption('chatgpt');
  const g3 = await opened2;
  await g3.waitForLoadState().catch(() => {});
  if (!(await g3.locator('#prompt-textarea').count())) await g3.reload();
  await g3.waitForTimeout(4000);
  const box3 = await g3.locator('#prompt-textarea').innerText();
  console.log('dashboard -> ChatGPT', box3.startsWith("I'm bringing over a conversation from Claude"), Math.round(box3.length / 1000) + 'k chars');
  await d.bringToFront();
  await d.waitForFunction(() => document.querySelector('.movestate')?.textContent.length > 0, null, { timeout: 10000 }).catch(() => {});
  console.log('dashboard status', await d.locator('.movestate').first().innerText());
  console.log('background tab closed', !ctx.pages().some((pg) => pg.url().includes(`/chat/${CHAT}`) && pg !== p));
  await d.locator('select.move').first().scrollIntoViewIfNeeded();
  await d.screenshot({ path: `${OUT}/dashboard-move.png` });
  console.log('errors', errs.join(' | ') || 'none');
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
