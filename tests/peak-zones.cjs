// Claude's peak hours in the person's own time zone: the same Pacific schedule shown as local
// days and times in Dubai, Tokyo, Sydney and London, with the move when clocks change.
// Usage: node tests/peak-zones.cjs <out-dir>
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const EXT = path.join(os.tmpdir(), 'tp-zones');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'tp-zones-shots');
fs.mkdirSync(OUT, { recursive: true });
execSync(`rm -rf ${EXT} && cp -r ${SRC} ${EXT}`);

(async () => {
  for (const zone of ['Asia/Dubai', 'Asia/Tokyo', 'Australia/Sydney', 'Europe/London']) {
    const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tpz-')), {
      headless: true, channel: 'chromium', env: { ...process.env, TZ: zone }, locale: 'en-GB',
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1200, height: 900 },
    });
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker');
    const id = new URL(sw.url()).host;
    await new Promise((r) => setTimeout(r, 1500));
    const errs = [];
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.setViewportSize({ width: 380, height: 640 });
    await p.goto(`chrome-extension://${id}/src/ui/panel.html`);
    await p.waitForTimeout(1200);
    const tz = await p.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    const note = await p.locator('.peaknote').allTextContents();
    const o = await ctx.newPage();
    o.on('pageerror', (e) => errs.push(e.message));
    await o.goto(`chrome-extension://${id}/src/options/options.html#peak`);
    await o.waitForTimeout(1200);
    const opt = await o.locator('.peaklocal').innerText();
    await o.locator('#peak').screenshot({ path: `${OUT}/${zone.replace('/', '-')}-options.png` });
    const d = await ctx.newPage();
    d.on('pageerror', (e) => errs.push(e.message));
    await d.goto(`chrome-extension://${id}/src/dashboard/dashboard.html`);
    await d.waitForTimeout(1500);
    const dash = await d.evaluate(() => [...document.querySelectorAll('.chat')].map((c) => c.innerText).find((t) => /Shown in your time/.test(t)) || '');
    console.log(`\n${zone} (browser says ${tz})`);
    console.log(' panel:', note.join(' | '));
    console.log(' settings:', opt.replace(/\n+/g, ' | '));
    console.log(' dashboard:', dash.replace(/\n+/g, ' | ').slice(0, 300));
    console.log(' errors', errs.length ? errs : 'none');
    await ctx.close();
  }
})();
