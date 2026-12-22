// Security regression tests that need no browser: names from logs and pages that match built-in
// JavaScript properties, oversized input, and text the tokenizer refuses. Runs in CI.
//   node tests/security.mjs

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  pass  ${name}`); };

globalThis.chrome = { runtime: { id: 'tokenpulse-test', getURL: (p) => `chrome-extension://tokenpulse-test/${p}` } };

const { vet } = await import('../src/background/validate.js');
const page = { id: 'tokenpulse-test', frameId: 0, tab: { id: 1, url: 'https://grok.com/' }, url: 'https://grok.com/', origin: 'https://grok.com' };
await test('Messages named after built-in properties are refused', async () => {
  for (const type of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.equal((vet({ type }, page, ['grok'])).ok, false, type);
});
await test('Fields named after built-in properties are refused', async () => {
  const msg = JSON.parse('{"type":"tp:hello","toString":1}');
  assert.equal((vet(msg, page, ['grok'])).ok, false);
});
await test('A site that is off gets nothing and is told to stop', async () => {
  const v = vet({ type: 'tp:hello' }, page, []);
  assert.equal(v.ok, false); assert.equal(v.off, true);
});

const { grokModelName } = await import('../src/lib/grok-models.js');
await test('Model names always come back as text', () => { for (const m of ['constructor', '__proto__', 'grok-4']) assert.equal(typeof grokModelName(m), 'string', m); });

const { countTokens } = await import('../src/lib/count.js');
await test('Special tokens in a message are counted, not refused', () => {
  const plain = countTokens('hello world');
  assert.ok(countTokens('hello <|endoftext|> world <|im_start|>') > plain && plain > 0);
  assert.equal(countTokens(null), 0);
});

await test('Project, model and session names from logs cannot reach built-in objects', () => {
  const home = mkdtempSync(join(tmpdir(), 'tp-sec-'));
  try {
    for (const name of ['__proto__', 'constructor', 'website']) {
      const dir = join(home, '.claude', 'projects', name); mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${name}.jsonl`), `${JSON.stringify({
        type: 'assistant', timestamp: new Date().toISOString(), sessionId: name, cwd: `/work/${name}`, requestId: `r-${name}`,
        message: { id: `m-${name}`, model: name === 'website' ? 'claude-opus-5-5' : name, usage: { input_tokens: 10, output_tokens: 5 } },
      })}\n`);
    }
    const url = new URL('../companion/summary.mjs', import.meta.url).href;
    const env = { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: home, XDG_CACHE_HOME: join(home, 'c'), CLAUDE_CONFIG_DIR: '', CODEX_HOME: '' };
    const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
      `const m = await import(${JSON.stringify(url)}); const r = m.summarise(); console.log(JSON.stringify({ clean: Object.keys(Object.getPrototypeOf({})).length === 0 && ({})[0] === undefined, r: JSON.stringify(r) }));`], { env, encoding: 'utf8' }));
    assert.equal(out.clean, true, 'Object.prototype was changed');
    for (const name of ['__proto__', 'constructor', 'website']) assert.ok(out.r.includes(`"${name}"`), `${name} is missing from the summary`);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

await test('Launcher paths are quoted so shells read them literally', () => {
  const src = readFileSync(join(ROOT, 'companion/install.mjs'), 'utf8');
  const line = src.match(/const forSh = .*;/)[0];
  const forSh = new Function(`${line} return forSh;`)();
  const odd = "/tmp/it's $(id) `id` \"x\" %PATH%";
  if (process.platform !== 'win32') assert.equal(execFileSync('sh', ['-c', `printf %s ${forSh(odd)}`], { encoding: 'utf8' }), odd);
  const forCmd = new Function(`${src.match(/const forCmd = .*;/)[0]} return forCmd;`)();
  assert.equal(forCmd('C:\\%x%\\node.exe'), '"C:\\%%x%%\\node.exe"');
});

console.log(`\nAll ${n} security tests passed`);
