// Reads what chrome://extensions would list as TokenPulse errors after exercising the cases that
// produced errors on a real machine: a site whose own CSP blocks its trackers (grok.com), and
// several sites switched on at the same moment. Usage: node tests/errors-page.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = process.env.TP_SRC || path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-errpage');
execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);
const man = JSON.parse(fs.readFileSync(`${EXT}/manifest.json`));
man.host_permissions = [...(man.host_permissions || []), ...(man.optional_host_permissions || [])];
fs.writeFileSync(`${EXT}/manifest.json`, JSON.stringify(man));
// TP_PROBE=1 plants one known error, to prove the errors list is being collected.
if (process.env.TP_PROBE) {
  fs.appendFileSync(`${EXT}/src/background/main.js`, "\nsetTimeout(() => Promise.reject(new Error('probe')), 4000);\n");
  fs.appendFileSync(`${EXT}/src/content/page-hook.js`, "\nsetTimeout(() => { throw new Error('probe-page'); }, 200);\n");
}

const grok = `<!doctype html><html><head><title>Grok</title></head><body><main><textarea></textarea></main>
<script>setTimeout(() => {
  fetch('https://tags.srv.stackadapt.com/sa.jpeg').catch(() => {});
  fetch('https://px.ads.linkedin.com/wa/').catch(() => {});
  fetch('/rest/rate-limits', { method: 'POST', body: JSON.stringify({ requestKind: 'DEFAULT', modelName: 'grok-4' }) }).then((r) => r.json()).catch(() => {});
}, 300);</script></body></html>`;

let failed = 0;
(async () => {
  // Chrome only collects extension errors while developer mode is on, so start with it on.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tpe-'));
  fs.mkdirSync(path.join(dir, 'Default'));
  fs.writeFileSync(path.join(dir, 'Default', 'Preferences'), JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
  const ctx = await chromium.launchPersistentContext(dir, {
    headless: false, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--headless=new'],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;

  const ext = await ctx.newPage();
  await ext.goto('chrome://extensions/');
  await ext.evaluate(() => new Promise((r) => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, r)));
  await ext.evaluate((extensionId) => new Promise((r) => chrome.developerPrivate.updateExtensionConfiguration({ extensionId, errorCollection: true }, r)), id);

  await ctx.route('https://grok.com/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/rest/rate-limits') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ remainingQueries: 10, totalQueries: 20, windowSizeSeconds: 7200 }) });
    return route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': "connect-src 'self'" }, body: grok });
  });

  // Turn several sites on at once, as the settings page does.
  const opt = await ctx.newPage();
  await opt.goto(`chrome-extension://${id}/src/options/options.html`);
  // Overlapping registrations of the same site, the race that caused "Duplicate script ID" on a
  // real machine (there the second one came from chrome.permissions.onAdded).
  await sw.evaluate(async () => { await chrome.scripting.unregisterContentScripts(); });
  const answers = await opt.evaluate(() => Promise.all(['gemini', 'perplexity', 'deepseek', 'mistral', 'copilot', 'grok', 'gemini', 'grok']
    .map((provider) => chrome.runtime.sendMessage({ type: 'ui:enable', provider }))));
  failed = answers.filter((a) => !a?.ok).length;
  console.log(failed ? `${failed} of ${answers.length} overlapping enables failed` : `all ${answers.length} overlapping enables worked`);
  await opt.waitForTimeout(800);

  const g = await ctx.newPage();
  await g.goto('https://grok.com/');
  await g.waitForTimeout(2500);
  await g.reload();
  await g.waitForTimeout(2000);

  // The hook must still see what grok.com fetches for itself.
  const grokSeen = await sw.evaluate(() => new Promise((r) => {
    const o = indexedDB.open('tokenpulse');
    o.onsuccess = () => { const q = o.result.transaction('kv').objectStore('kv').get('grok:limits'); q.onsuccess = () => r(q.result || null); };
  }));
  console.log('grok limits seen', JSON.stringify(grokSeen?.models || grokSeen));
  if (!grokSeen) failed += 1;

  await ext.goto('chrome://extensions/');
  const info = await ext.evaluate((id) => new Promise((r) => chrome.developerPrivate.getExtensionInfo(id, r)), id);
  console.log('collect', JSON.stringify(info.errorCollection), 'devmode', await ext.evaluate(() => new Promise((r) => chrome.developerPrivate.getProfileConfiguration(r))).then((c) => c.inDeveloperMode));
  const all = [...(info.runtimeErrors || []), ...(info.manifestErrors || [])];
  console.log(all.length ? all.map((e) => `- ${e.message} @ ${e.source}`).join('\n') : 'errors page: empty');
  const got = await sw.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id).sort());
  console.log('registered', got.join(' '));
  await ctx.close();
  process.exit(all.length || failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
