// Checks the full Claude context count, the draft counter, replies left, and the export and
// hand-off buttons, on a mocked claude.ai. Usage: node tests/context.cjs <out-dir>
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-context');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'tp-context-shots');
fs.mkdirSync(OUT, { recursive: true });
execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);
const man = JSON.parse(fs.readFileSync(`${EXT}/manifest.json`));
man.host_permissions = [...(man.host_permissions || []), ...(man.optional_host_permissions || [])];
fs.writeFileSync(`${EXT}/manifest.json`, JSON.stringify(man));
// Open shadow roots in this test copy only, so the test can find the buttons.
const cs = `${EXT}/src/content/content.js`;
fs.writeFileSync(cs, fs.readFileSync(cs, 'utf8').replaceAll("attachShadow({ mode: 'closed' })", "attachShadow({ mode: 'open' })"));

const ORG = '11111111-2222-3333-4444-555555555555';
const CHAT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const PROJECT = 'bbbbbbbb-1111-2222-3333-444444444444';
const now = Date.now();
const usage = {
  limits: [
    { kind: 'session', percent: 40, resets_at: new Date(now + 3 * 3600e3).toISOString() },
    { kind: 'weekly_all', percent: 31, resets_at: new Date(now + 4 * 86400e3).toISOString() },
  ],
};
const brief = 'Old Port Solutions positions itself as the strategy partner for UAE brands, with design and media under one roof. ';
const conversation = {
  uuid: CHAT, name: 'Old Port launch plan', model: 'claude-opus-5-5', project_uuid: PROJECT,
  updated_at: new Date(now).toISOString(), current_leaf_message_uuid: 'm4',
  settings: { enabled_web_search: true },
  chat_messages: [
    { uuid: 'm1', parent_message_uuid: '00000000-0000-4000-8000-000000000000', sender: 'human', index: 0,
      content: [{ type: 'text', text: 'Plan the Old Port Solutions launch week for oldport.ae.' }],
      attachments: [{ id: 'a1', file_name: 'brand-notes.txt', file_size: 1000, file_type: 'text/plain', extracted_content: brief.repeat(400) }],
      files: [{ file_kind: 'image', file_uuid: 'f1', file_name: 'hero.png', original_asset: { url: '/x', image_width: 2000, image_height: 1200 } },
        { file_kind: 'document', file_uuid: 'f2', file_name: 'deck.pdf' }] },
    { uuid: 'm2', parent_message_uuid: 'm1', sender: 'assistant', index: 1,
      content: [
        { type: 'thinking', thinking: 'Plan the week around the site launch. '.repeat(300) },
        { type: 'tool_use', id: 't1', name: 'web_search', input: { query: 'UAE agency launch week ideas' } },
        { type: 'tool_result', tool_use_id: 't1', name: 'web_search', content: [{ type: 'text', text: 'Result: launch checklists for agencies. '.repeat(900) }] },
        { type: 'text', text: 'Old Port Solutions launch week covers the website, three LinkedIn posts and a short video. '.repeat(40) }],
      attachments: [], files: [] },
    { uuid: 'm3', parent_message_uuid: 'm2', sender: 'human', index: 2, content: [{ type: 'text', text: 'Now expand every post into a full brief.' }], attachments: [], files: [] },
    { uuid: 'm4', parent_message_uuid: 'm3', sender: 'assistant', index: 3, content: [{ type: 'text', text: `Brief: ${brief.repeat(1500)}` }], attachments: [], files: [] },
    // An abandoned branch, which Claude no longer reads.
    { uuid: 'x1', parent_message_uuid: 'm2', sender: 'human', index: 2, content: [{ type: 'text', text: 'Old draft. '.repeat(5000) }], attachments: [], files: [] },
  ],
};
const project = { uuid: PROJECT, name: 'Old Port Solutions', prompt_template: 'You help Old Port Solutions, a Dubai strategy, design and media studio. Write in plain English.' };
const docs = [{ uuid: 'd1', file_name: 'services.md', content: 'Old Port services: strategy, brand, websites, media production. '.repeat(300) }];

const page = `<!doctype html><html><head><title>Old Port launch plan - Claude</title><style>
body { margin: 0; background: #262624; color: #F5F4EF; font-family: system-ui, sans-serif; font-size: 14px; display: flex; height: 100vh; }
nav { width: 270px; background: #1F1E1D; height: 100vh; }
main { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.box { width: 640px; border-radius: 20px; background: #30302E; border: 1px solid #3d3d3a; padding: 14px 16px 10px; box-sizing: border-box; }
.ed { min-height: 48px; outline: none; color: #F5F4EF; }
</style></head><body><nav></nav>
<main><div style="width:640px;margin-bottom:24px;max-height:300px;overflow:hidden"><div data-testid="user-message">Plan the Old Port Solutions launch week for oldport.ae.</div><div class="font-claude-response">${'Old Port Solutions launch week covers the website, three LinkedIn posts and a short video. '.repeat(40)}</div><div data-testid="user-message">Now expand every post into a full brief.</div><div class="font-claude-response">Brief: ${brief.repeat(1500)}</div></div>
<div class="box"><fieldset style="border:0;margin:0;padding:0"><div class="ed" contenteditable="true" data-testid="chat-input"></div></fieldset></div></main>
<script>document.cookie='lastActiveOrg=${ORG}; path=/';</script></body></html>`;

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpc-')), {
    headless: true, channel: 'chromium', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1440, height: 900 },
  });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://claude.ai' });
  let convReads = 0;
  await ctx.route('https://claude.ai/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/api/organizations') return route.fulfill({ json: [{ uuid: ORG, name: 'Old Port Solutions', capabilities: ['chat', 'claude_max'], rate_limit_tier: 'default_claude_max_5x', plan_display_name: 'Max 5x' }] });
    if (u.pathname === `/api/organizations/${ORG}/usage`) return route.fulfill({ json: usage });
    if (u.pathname === `/api/organizations/${ORG}/chat_conversations/${CHAT}` && u.search === '?tree=True&rendering_mode=messages&render_all_tools=true') { convReads += 1; return route.fulfill({ json: conversation }); }
    if (u.pathname === `/api/organizations/${ORG}/projects/${PROJECT}`) return route.fulfill({ json: project });
    if (u.pathname === `/api/organizations/${ORG}/projects/${PROJECT}/docs`) return route.fulfill({ json: docs });
    if (u.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: 'text/html', body: page });
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  await new Promise((r) => setTimeout(r, 1500));

  // Two measured replies this session, so "replies left" has something to go on.
  await sw.evaluate(async ({ ORG, CHAT }) => {
    const req = indexedDB.open('tokenpulse');
    const db = await new Promise((r) => { req.onsuccess = () => r(req.result); });
    const t = Date.now();
    await new Promise((r) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put([
      { t: t - 20 * 60e3, turnId: 'a', conv: CHAT, title: 'Old Port launch plan', session: 4, weekly: 1, measured: true },
      { t: t - 5 * 60e3, turnId: 'b', conv: CHAT, title: 'Old Port launch plan', session: 6, weekly: 1, measured: true },
    ], `claude:turns:${ORG}`); tx.oncomplete = r; });
  }, { ORG, CHAT });

  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(`https://claude.ai/chat/${CHAT}`);
  await p.waitForTimeout(6000);
  const top = p.locator('tokenpulse-top');
  const chip = await top.locator('.chip').innerText().catch(() => '');
  console.log('chip', JSON.stringify(chip.replace(/\s+/g, ' ')));
  console.log('conversation reads', convReads, 'errors', errs.join(' | ') || 'none');
  await top.locator('.chip').click();
  await p.waitForTimeout(400);
  const card = await top.locator('.card').innerText();
  for (const want of ['What Claude reads each turn', 'Tool calls and results (1)', 'Pasted text and files (1)', 'Images (1)', 'Project "Old Port Solutions", 1 file', 'Earlier thinking', 'of 1M (Opus 5.5)', 'Next turn at API prices', 'Replies left', 'about 12', '1 uploaded file is not counted']) {
    console.log(card.includes(want) ? 'ok  ' : 'MISS', want);
  }
  await p.screenshot({ path: `${OUT}/context-card.png`, fullPage: false });

  // Draft counter (close the card first; it sits over the page)
  await top.locator('.chip').click();
  await p.locator('[data-testid="chat-input"]').click();
  await p.keyboard.type('Draft a short launch post for Old Port Solutions on LinkedIn.');
  await p.waitForTimeout(1500);
  const bar = await p.locator('tokenpulse-bar .bar').innerText().catch(() => '');
  console.log('bar', JSON.stringify(bar.replace(/\s+/g, ' ')));
  const chip2 = await top.locator('.chip').innerText();
  console.log('draft in chip', /draft/.test(chip2));
  await p.screenshot({ path: `${OUT}/context-draft.png` });
  // Clearing the box clears the draft
  await p.keyboard.press('Control+A');
  await p.keyboard.press('Backspace');
  await p.waitForTimeout(1500);
  console.log('draft cleared', !/Draft/.test(await p.locator('tokenpulse-bar .bar').innerText().catch(() => '')));

  // Export
  await top.locator('.chip').click();
  await p.waitForTimeout(300);
  await top.locator('button.act', { hasText: 'Copy as Markdown' }).click();
  await p.waitForTimeout(400);
  const md = await p.evaluate(() => navigator.clipboard.readText());
  console.log('markdown', md.startsWith('# Old Port launch plan') && md.includes('## You') && md.includes('## Claude'), md.length);
  // Hand-off note goes into the empty box, unsent
  await top.locator('button.act', { hasText: 'Ask for a hand-off note' }).click();
  await p.waitForTimeout(300);
  console.log('hand-off in box', (await p.locator('[data-testid="chat-input"]').innerText()).startsWith('Write a hand-off note'));
  const popup = ctx.waitForEvent('page', { timeout: 3000 }).catch(() => null);
  await top.locator('button.act', { hasText: 'New chat from last reply' }).click();
  const np = await popup;
  console.log('new chat opened', np ? new URL(np.url()).pathname : 'none', 'clipboard', (await p.evaluate(() => navigator.clipboard.readText())).startsWith('Continuing from an earlier chat'));
  await p.screenshot({ path: `${OUT}/context-actions.png` });

  // Turned off: no reads of the conversation
  const before = convReads;
  const opt = await ctx.newPage();
  const id = new URL(sw.url()).host;
  await opt.goto(`chrome-extension://${id}/src/options/options.html`);
  await opt.waitForTimeout(800);
  const s = await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'ui:state' }).then((x) => x.settings));
  await opt.evaluate((sv) => chrome.runtime.sendMessage({ type: 'ui:set-settings', settings: { ...sv, pill: { ...sv.pill, fullContext: false } } }), s);
  await opt.close();
  await p.reload();
  await p.waitForTimeout(5000);
  console.log('off: conversation reads after reload', convReads - before);
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
