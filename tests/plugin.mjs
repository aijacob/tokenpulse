// Tests for the Claude Code and Codex plugins that need no app. Runs in CI.
//   node tests/plugin.mjs
// The Claude Code plugin's own tests run in Claude Code: claude plugin test plugins/claude-code

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  pass  ${name}`); };

const browser = await import('../src/lib/pace.js');
const claude = await import('../plugins/claude-code/hooks/figures.ts');
const codex = await import('../plugins/codex/server/answers.mjs');

await test('Pace follows the same rules in the extension and both plugins', () => {
  for (let used = 0; used <= 110; used += 0.5) for (const gone of [null, 0, 2.9, 3, 10, 33.3, 50, 75, 99, 100]) {
    const want = browser.paceStatus(used, gone ?? NaN);
    assert.equal(claude.paceStatus(used, gone), want, `${used} of ${gone}`);
    assert.equal(codex.paceStatus(used, gone ?? NaN), want, `${used} of ${gone}`);
  }
});

const HOUR = 3_600_000, now = Date.UTC(2026, 11, 22, 8);
const five = (used, left) => ({ kind: 'five_hour', used, resetsAt: now + left * HOUR });
await test('Countdowns, shares of the window and the run-out estimate', () => {
  assert.equal(claude.duration(2 * HOUR + 10 * 60_000), '2 h 10 min');
  assert.equal(claude.brief(3 * 24 * HOUR + 4 * HOUR), '3d 4h');
  assert.equal(claude.elapsed(five(0, 2), now), 60);
  // 90% used after 3 of 5 hours: the last 10% lasts 20 minutes, 1 h 40 min before the reset.
  assert.equal(claude.duration(claude.shortBy(five(90, 2), now)), '1 h 40 min');
  assert.equal(claude.shortBy(five(40, 2), now), null);
  assert.equal(claude.elapsed({ kind: 'constructor', used: 1, resetsAt: now + HOUR }, now), null);
  assert.equal(claude.count(999_949), '1M'); assert.equal(claude.count(76_000), '76k'); assert.equal(claude.percent(0.4), '<1%');
});
await test('Peak hours match the extension, around the clock and across clock changes', async () => {
  const { peakNow } = await import('../src/lib/peak.js');
  const { peak } = await import('../plugins/claude-code/hooks/peak.ts');
  for (const from of [Date.UTC(2026, 11, 21), Date.UTC(2027, 2, 12), Date.UTC(2026, 9, 30)]) for (let i = 0; i < 24 * 8; i++) {
    const t = from + i * HOUR + 17 * 60_000, want = peakNow(undefined, t), got = peak(t);
    assert.equal(got.isOn, want.active, new Date(t).toISOString());
    assert.equal(t + got.changesIn, want.active ? want.end : want.next.start, new Date(t).toISOString());
  }
});
await test('A long hand-off fits, keeps the first and last messages and says what it left out', async () => {
  const { handoff, spoken, PASTE_LIMIT } = await import('../plugins/claude-code/hooks/handoff.ts');
  const { taskOf } = await import('../plugins/claude-code/hooks/tasks.ts');
  const said = spoken(Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `message ${i} ${'x'.repeat(4000)}` })));
  const h = handoff(said, [], taskOf('check'), '', '2026-12-22');
  assert.ok(h.text.length < PASTE_LIMIT + 1500, String(h.text.length));
  assert.ok(h.left > 0 && h.text.includes(`_[${h.left} messages in the middle left out to fit]_`));
  assert.ok(h.text.includes('message 0 ') && h.text.includes('message 59 ') && h.text.includes("Check Claude's last reply"));
  const one = handoff([{ role: 'user', text: 'y'.repeat(200_000) }], [], taskOf('nonsense'), '', 'd');
  assert.ok(one.text.length < PASTE_LIMIT && one.text.includes('[cut to fit]'));
});
await test('A limit is dropped once its reset has passed', () => {
  assert.deepEqual(claude.current({ limits: [five(88, -1)], at: now, isLive: false }, now), []);
  assert.equal(codex.limitOf({ usedPercent: 88, windowMinutes: 300, resetsAt: now - 1 }, now), null);
});
await test('The Codex server answers only what it offers', () => {
  const home = mkdtempSync(join(tmpdir(), 'tp-plug-'));
  try {
    const lines = [
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { method: 'notifications/initialized' },
      { id: 2, method: 'tools/list' }, { id: 3, method: 'tools/call', params: { name: '__proto__' } },
      { id: 4, method: 'resources/read', params: { uri: 'file:///etc/passwd' } }, { id: 5, method: 'constructor' },
      { id: 6, method: 'tools/call', params: { name: 'usage', arguments: {} } },
    ];
    // An empty home and no codex on the PATH: no figures, and it says so.
    const r = spawnSync(process.execPath, [join(ROOT, 'plugins/codex/server/server.mjs')], { input: lines.map((l) => JSON.stringify({ jsonrpc: '2.0', ...l })).join('\n') + '\n', env: { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: home, XDG_CACHE_HOME: home, CODEX_HOME: '', CLAUDE_CONFIG_DIR: '', PATH: home }, encoding: 'utf8', timeout: 30000 });
    const by = Object.fromEntries(r.stdout.trim().split('\n').map((l) => JSON.parse(l)).map((m) => [m.id, m]));
    assert.equal(by[1].result.serverInfo.name, 'tokenpulse');
    assert.deepEqual(by[2].result.tools.map((t) => [t.name, t.annotations.readOnlyHint]), [['usage', true]]);
    for (const id of [3, 4, 5]) assert.ok(by[id].error, `request ${id} should be refused`);
    assert.match(by[6].result.content[0].text, /has not reported any limits yet/);
    assert.deepEqual(by[6].result.structuredContent.limits, []);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
await test('Both plugins and their marketplaces agree on name and version', () => {
  const j = (f) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
  assert.equal(j('.claude-plugin/marketplace.json').plugins[0].name, j('plugins/claude-code/.claude-plugin/plugin.json').name);
  assert.equal(j('.agents/plugins/marketplace.json').plugins[0].name, j('plugins/codex/.codex-plugin/plugin.json').name);
  assert.ok(readFileSync(join(ROOT, 'plugins/codex/server/answers.mjs'), 'utf8').includes(`const VERSION = '${j('plugins/codex/.codex-plugin/plugin.json').version}'`));
});

console.log(`\nAll ${n} plugin tests passed`);
