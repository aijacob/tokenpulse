#!/usr/bin/env node
// TokenPulse security self-audit. No dependencies, no network.
//
//   node scripts/audit.mjs
//
// Fails (exit 1) if the extension asks for more than it needs, could run injected markup,
// could talk to a server that is not an AI site, or keeps data where web pages can reach it.

import { differing } from './directory-plugin.mjs';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const problems = [];
const passes = [];
const fail = (msg) => problems.push(msg);
const pass = (msg) => passes.push(msg);

// ---------- manifest ----------

const m = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
const ALLOWED_PERMISSIONS = new Set(['alarms', 'notifications', 'scripting', 'sidePanel']);
const AI_HOSTS = ['claude.ai', 'chatgpt.com', 'gemini.google.com', 'grok.com', 'www.perplexity.ai', 'chat.deepseek.com', 'chat.mistral.ai', 'copilot.microsoft.com', 'www.kimi.com', 'www.kimi.ai', 'cursor.com'];
// Addresses that only forward to one above (checked 25 December 2026): access to them would go unused.
const FORWARDS = ['chat.openai.com', 'perplexity.ai', 'kimi.com', 'kimi.ai', 'www.cursor.com'];

if (m.manifest_version !== 3) fail('Manifest must be version 3');
const extra = (m.permissions || []).filter((p) => !ALLOWED_PERMISSIONS.has(p));
if (extra.length) fail(`Unexpected permissions: ${extra.join(', ')}`); else pass(`Permissions limited to ${[...ALLOWED_PERMISSIONS].join(', ')}`);
// The AI sites are granted at install so every AI works from the start; nothing else may be.
const hostOf = (o) => o.replace(/^https:\/\//, '').replace(/\/\*$/, '');
const badHosts = (m.host_permissions || []).filter((o) => !o.startsWith('https://') || !AI_HOSTS.includes(hostOf(o)));
const forwards = [...(m.host_permissions || []), ...(m.optional_host_permissions || [])].filter((o) => FORWARDS.includes(hostOf(o)));
if (forwards.length) fail(`Access to addresses that only forward elsewhere: ${forwards.join(', ')}`);
if (badHosts.length) fail(`Install-time host access beyond the AI sites: ${badHosts.join(', ')}`); else pass(`Install-time host access limited to the ${(m.host_permissions || []).length} AI site patterns`);
if ((m.host_permissions || []).some((o) => /<all_urls>|\*:\/\/\*|https:\/\/\*\//.test(o))) fail('Wildcard host access found');
const optExtra = (m.optional_permissions || []).filter((p) => p !== 'nativeMessaging');
if (optExtra.length) fail(`Unexpected optional permissions: ${optExtra.join(', ')}`); else pass('Only optional permission is nativeMessaging, for the companion, asked for when you connect coding agents');
for (const o of m.optional_host_permissions || []) {
  const host = o.replace(/^https:\/\//, '').replace(/\/\*$/, '');
  if (!o.startsWith('https://') || !(AI_HOSTS.includes(host) || ['status.claude.com', 'status.openai.com'].includes(host))) fail(`Optional host is not a known AI site or status page: ${o}`);
}
if ((m.optional_host_permissions || []).some((o) => /<all_urls>|\*:\/\/\*|https:\/\/\*\//.test(o))) fail('Wildcard host access found');
if (m.externally_connectable) fail('externally_connectable lets other sites or extensions talk to TokenPulse'); else pass('No external messaging');
if (m.web_accessible_resources) fail('web_accessible_resources lets pages detect or load extension files'); else pass('No files exposed to web pages');
if (m.incognito !== 'not_allowed') fail('Incognito should be not_allowed'); else pass('Does not run in Incognito');
const csp = m.content_security_policy?.extension_pages || '';
for (const d of ["script-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "require-trusted-types-for 'script'", "trusted-types 'none'"]) {
  if (!csp.includes(d)) fail(`CSP is missing: ${d}`);
}
if (/unsafe-(inline|eval)|wasm-unsafe|\bhttp:|data:|blob:|\*/.test(csp)) fail('CSP allows unsafe sources');
if (!problems.some((p) => p.startsWith('CSP'))) pass('Strict CSP with Trusted Types on every extension page');

// ---------- source ----------

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|mjs|html)$/.test(name)) files.push(p);
  }
})(join(ROOT, 'src'));

const BANNED = [
  [/\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML\s*\(|document\.write\s*\(/, 'writes HTML from strings'],
  [/\beval\s*\(|new\s+Function\s*\(|setTimeout\s*\(\s*['"`]|setInterval\s*\(\s*['"`]/, 'runs strings as code'],
  [/chrome\.storage\./, 'uses chrome.storage, which content scripts can read'],
  [/chrome\.cookies|chrome\.history|chrome\.webRequest|chrome\.debugger/, 'uses a sensitive API'],
  [/\bhttp:\/\/(?!www\.w3\.org)/, 'contains a plain http URL'],
  [/localStorage\.setItem\(['"][^'"]*(token|key|secret|session)/i, 'stores something secret in localStorage'],
];
// The opt-in service status check may name the two public status pages, and only in these files.
const STATUS_HOSTS = ['status.claude.com', 'status.openai.com'];
const STATUS_FILES = ['src/background/status.js', 'src/options/options.js'];
const CITE_HOSTS = ['x.com', 'www.anthropic.com', 'support.claude.com'];
// A plain link for people to open (the companion download), never fetched by TokenPulse.
const LINK_HOSTS = { 'github.com': 'src/options/options.js' };
let clean = true;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const rel = relative(ROOT, f);
  src.split('\n').forEach((line, i) => {
    if (/^\s*\/\//.test(line)) return;
    for (const [re, why] of BANNED) if (re.test(line)) { fail(`${rel}:${i + 1} ${why}`); clean = false; }
  });
  // Every absolute URL in code must be an AI site or a standard namespace.
  for (const [, host] of src.matchAll(/https:\/\/([a-z0-9.-]+)/gi)) {
    const statusOk = STATUS_HOSTS.includes(host) && STATUS_FILES.includes(rel.replace(/\\/g, '/'));
    // Peak-hours facts cite their sources as links people can open; nothing ever fetches them
    // (the fetch check below still allows network code only in net.js, status.js and content.js).
    const citeOk = (CITE_HOSTS.includes(host) && rel.replace(/\\/g, '/') === 'src/lib/peak.js') || LINK_HOSTS[host] === rel.replace(/\\/g, '/');
    if (!AI_HOSTS.includes(host) && host !== 'www.w3.org' && !statusOk && !citeOk) { fail(`${rel} references ${host}`); clean = false; }
  }
}
if (clean) pass(`No HTML injection, no string eval, no chrome.storage, no third-party URLs in ${files.length} source files`);

// fetch() only in the two places that talk to AI sites, each behind an allow list.
const fetchers = files.filter((f) => /\bfetch\s*\(/.test(readFileSync(f, 'utf8'))).map((f) => relative(ROOT, f)).sort();
const expected = ['src/background/net.js', 'src/background/status.js', 'src/content/content.js', 'src/lib/i18n.js'];
// i18n.js may only read TokenPulse's own translation files.
const i18nFetches = [...readFileSync(join(ROOT, 'src/lib/i18n.js'), 'utf8').matchAll(/\bfetch\s*\(([^)]*\))/g)].map((m) => m[1]);
const i18nOwnOnly = i18nFetches.length === 1 && /^chrome\.runtime\.getURL\(`src\/i18n\/\$\{code\}\.json`\)$/.test(i18nFetches[0]);
if (JSON.stringify(fetchers) !== JSON.stringify(expected) || !i18nOwnOnly) fail(`Unexpected network code in: ${fetchers.join(', ')}`);
else pass('Network calls only in net.js and content.js behind one allow list, plus the opt-in status check and its own translation files; the page hook makes none');
{
  const st = readFileSync(join(ROOT, 'src/background/status.js'), 'utf8');
  const fetches = [...st.matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1].trim());
  const urls = [...st.matchAll(/url: '([^']+)'/g)].map((m) => m[1]);
  const fixed = fetches.length === 1 && fetches[0] === 'p.url' && urls.length === 2 && urls.every((u) => /^https:\/\/status\.(claude|openai)\.com\/api\/v2\/status\.json$/.test(u));
  if (fixed && /credentials: 'omit'/.test(st) && /redirect: 'error'/.test(st)) pass('Status check reads two fixed public addresses without cookies or redirects');
  else fail('status.js must fetch only its two fixed status addresses, without cookies or redirects');
}

// ---------- companion ----------

const comp = readdirSync(join(ROOT, 'companion')).filter((f) => f.endsWith('.mjs'));
let compClean = true;
for (const f of comp) {
  const src = readFileSync(join(ROOT, 'companion', f), 'utf8');
  if (/from ['"]node:(http|https|net|tls|dgram|dns|http2)['"]|require\(['"](http|https|net|tls|dgram)['"]\)|\bfetch\s*\(|WebSocket|XMLHttpRequest/.test(src)) { fail(`companion/${f} can reach the network`); compClean = false; }
  if (/child_process/.test(src) && !['codex-limits.mjs', 'install.mjs'].includes(f)) { fail(`companion/${f} starts other programs`); compClean = false; }
  if (/\beval\s*\(|new Function\s*\(/.test(src)) { fail(`companion/${f} evaluates strings`); compClean = false; }
}
const hostSrc = readFileSync(join(ROOT, 'companion', 'host.mjs'), 'utf8');
if (!/MAX_IN/.test(hostSrc) || !/unknown-request/.test(hostSrc)) { fail('companion host must cap request size and refuse unknown requests'); compClean = false; }
const inst = readFileSync(join(ROOT, 'companion', 'install.mjs'), 'utf8');
if (!/allowed_origins/.test(inst) || /allowed_origins:\s*\[\s*['"]\*/.test(inst)) { fail('companion must be limited to TokenPulse extension ids'); compClean = false; }
if (/execSync\(|shell:\s*true/.test(inst)) { fail('installer must not run commands through a shell'); compClean = false; }
if (compClean) pass(`Companion (${comp.length} files): no network modules, no eval, child processes only to ask Codex and to register with the browser, limited to TokenPulse ids`);
const pack = readFileSync(join(ROOT, 'scripts', 'pack.mjs'), 'utf8');
const devKey = (() => { try { return readFileSync(join(ROOT, 'scripts', 'dev-key.txt'), 'utf8').trim(); } catch { return ''; } })();
if (!/^MII[A-Za-z0-9+/=]{300,}$/.test(devKey) || !/m\.key = DEV_KEY/.test(pack)) fail('The unpacked build must add the fixed key from scripts/dev-key.txt, so the companion can trust one id');
else pass('Unpacked build keeps one fixed extension id for the companion; store builds carry none');

// ---------- hardening that must not slip back ----------

{
  const read = (f) => readFileSync(join(ROOT, f), 'utf8');
  const before = problems.length;
  // One tokenizer entry point, so a message with a special token can't stop the counting.
  for (const f of files) if (/vendor\/o200k\.js/.test(readFileSync(f, 'utf8')) && relative(ROOT, f).replace(/\\/g, '/') !== 'src/lib/count.js') fail(`${relative(ROOT, f)} should count through src/lib/count.js`);
  if ((read('src/background/net.js').match(/await isOn\(provider\)/g) || []).length < 2) fail('net.js must refuse every request to a site that is turned off');
  if (!/type: 'tp:stop'/.test(read('src/background/main.js')) || !/'tp:stop'/.test(read('src/content/content.js'))) fail('Turning a site off must stop its open tabs');
  if (!/Object\.create\(null\)/.test(read('companion/summary.mjs'))) fail('companion/summary.mjs must key names from logs in maps without a prototype');
  if (!/maxOutputLength/.test(read('companion/readers.mjs'))) fail('companion/readers.mjs must limit how far a compressed log can unpack');
  if (!/NoDefaultCurrentDirectoryInExePath/.test(read('companion/codex-limits.mjs'))) fail('companion must not look for codex in the current folder');
  if (problems.length === before) pass('Hardening in place: one tokenizer entry point, no requests to sites that are off, open tabs stop, safe maps and limits in the companion');
}

// The plugins for Claude Code and Codex: figures only, nothing sent, no other programs.
{
  const before = problems.length;
  const listed = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? listed(p) : [p]; });
  for (const f of listed(join(ROOT, 'plugins', 'claude-code', 'hooks'))) {
    const src = readFileSync(f, 'utf8'), rel = relative(ROOT, f);
    const nouns = [...src.matchAll(/\$\.([a-z]+)\b/g)].map((x) => x[1]).filter((x) => !['clock', 'command', 'prompt', 'session', 'state', 'store', 'ui'].includes(x));
    if (nouns.length) fail(`${rel} reaches ${[...new Set(nouns)].join(', ')}; it may only read usage and draw`);
    if (/e\.answer|prompt\.submit|tool\.call|turn\.step/.test(src)) fail(`${rel} looks at prompts, answers or tool calls`);
    // The conversation is read in one function, which only the copy buttons call.
    const reads = (src.match(/session\.messages/g) || []).length;
    if (reads && !(reads === 1 && /async function conversation\(\$: EngineInterface\)[^\n]*\n  const rows = await \$\.session\.messages\(\)/.test(src))) fail(`${rel} reads the conversation outside conversation()`);
  }
  // The edition for Anthropic's plugin directory never reads the conversation, and shares everything else.
  for (const f of listed(join(ROOT, 'plugins', 'claude-directory', 'hooks'))) {
    const src = readFileSync(f, 'utf8'), rel = relative(ROOT, f);
    const calls = [...src.matchAll(/\$\.([a-z]+)\.([a-zA-Z]+)/g)].map((x) => `${x[1]}.${x[2]}`).filter((x) => !['clock.every', 'clock.now', 'command.register', 'prompt.fill', 'prompt.read', 'session.usage', 'store.delete', 'store.get', 'store.keys', 'store.set', 'ui.copy', 'ui.open', 'ui.resolve', 'ui.toast'].includes(x));
    if (calls.length || /messages|e\.answer|prompt\.submit|tool\.call|turn\.step/.test(src.replace(/no messages/g, ''))) fail(`${rel} can read the conversation, or calls ${[...new Set(calls)].join(', ') || 'something new'}`);
  }
  if (differing().length) fail(`plugins/claude-directory is out of date; run node scripts/directory-plugin.mjs (${differing().join(', ')})`);
  const server = join(ROOT, 'plugins', 'codex', 'server');
  for (const f of listed(server)) {
    const src = readFileSync(f, 'utf8'), rel = relative(ROOT, f);
    if (/node:(http|https|net|tls|dgram|dns|http2)|\bfetch\s*\(|WebSocket|XMLHttpRequest|\beval\s*\(|new Function|innerHTML|insertAdjacentHTML|document\.write/.test(src)) fail(`${rel} can reach the network, run strings or write HTML`);
    if (/child_process/.test(src) && !f.endsWith('codex-limits.mjs')) fail(`${rel} starts other programs`);
  }
  for (const f of readdirSync(join(server, 'companion'))) {
    if (readFileSync(join(server, 'companion', f), 'utf8') !== readFileSync(join(ROOT, 'companion', f), 'utf8')) fail(`plugins/codex/server/companion/${f} differs from companion/${f}; copy it again`);
  }
  if (problems.length === before) pass('Plugins: Claude Code plugin reads usage, and the conversation only for its copy buttons; the directory edition never does; Codex plugin makes no network calls and uses the companion\'s own readers');
}

// Workflows: actions pinned to a commit, no values pasted into shell code, writing only where needed.
{
  const before = problems.length;
  const dir = join(ROOT, '.github', 'workflows');
  for (const f of readdirSync(dir)) {
    const y = readFileSync(join(dir, f), 'utf8');
    for (const [, u] of y.matchAll(/uses:\s*(\S+)/g)) if (!/@[0-9a-f]{40}$/.test(u)) fail(`${f}: ${u} is not pinned to a commit`);
    if (/\bnpx\s/.test(y)) fail(`${f}: npx downloads a tool at run time; use .github/tools and its lockfile`);
    if (!/^permissions:\n  contents: read$/m.test(y)) fail(`${f}: the default permission should be contents: read`);
    let inRun = -1;
    y.split('\n').forEach((line, i) => {
      const indent = line.search(/\S/);
      if (indent < 0) return;
      const run = line.match(/^(\s*(?:- )?)run:/);
      if (run) inRun = run[1].length; else if (inRun >= 0 && indent <= inRun) inRun = -1;
      if (inRun >= 0 && line.includes('${{')) fail(`${f}:${i + 1} puts a workflow value straight into a shell command; pass it through env`);
    });
  }
  if (problems.length === before) pass('Workflows: actions pinned to commits, tools from a lockfile, read-only by default, no values pasted into shell code');
}

// ---------- store policy (Chrome Web Store, Edge, Opera, Firefox) ----------

const store = [];
const sfail = (msg) => { store.push(msg); fail(msg); };

// Stores assign their own id and reject a package that sets one.
if ('key' in m) sfail('manifest.json has a "key": stores reject it. Keep it in scripts/dev-key.txt for the unpacked build only');
if ('update_url' in m) sfail('manifest.json has an update_url: store items must update from the store');
if (!/^\d+(\.\d+){0,3}$/.test(m.version) || m.version.split('.').some((n) => +n > 65535)) sfail(`Version ${m.version} is not 1 to 4 numbers of at most 65535`);
if (!m.minimum_chrome_version || +m.minimum_chrome_version < 116) sfail('minimum_chrome_version must be at least 116 (chrome.sidePanel.open)');
if (!/^https:\/\//.test(m.homepage_url || '')) sfail('homepage_url should point to the project page');

// Every permission is used, and every API that needs one has it.
const code = (() => {
  const out = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|mjs)$/.test(n)) out.push(readFileSync(p, 'utf8')); } };
  walk(join(ROOT, 'src'));
  return out.join('\n');
})();
const NEEDS = { alarms: /chrome\.alarms\./, notifications: /chrome\.notifications\./, scripting: /chrome\.scripting\./, sidePanel: /chrome\.sidePanel\./, nativeMessaging: /chrome\.runtime\.(sendNativeMessage|connectNative)\(/, storage: /chrome\.storage\.(local|sync|session|managed)\b/, cookies: /chrome\.cookies\./, webRequest: /chrome\.webRequest\./, downloads: /chrome\.downloads\./, contextMenus: /chrome\.contextMenus\./, offscreen: /chrome\.offscreen\./, identity: /chrome\.identity\./, history: /chrome\.history\./, bookmarks: /chrome\.bookmarks\./ };
const declared = [...(m.permissions || []), ...(m.optional_permissions || [])];
const unused = declared.filter((p) => NEEDS[p] && !NEEDS[p].test(code));
const missing = Object.entries(NEEDS).filter(([p, re]) => re.test(code.replace(/^\s*\/\/.*$/gm, '')) && !declared.includes(p)).map(([p]) => p);
if (unused.length) sfail(`Permissions declared but never used: ${unused.join(', ')}`);
if (missing.length) sfail(`APIs used without their permission: ${missing.join(', ')}`);

// Every message the manifest names exists in every language, within the stores' lengths.
const used = [...JSON.stringify(m).matchAll(/__MSG_(\w+)__/g)].map((x) => x[1]);
const locDir = join(ROOT, '_locales');
const locales = readdirSync(locDir);
if (!locales.includes(m.default_locale || '')) sfail(`default_locale ${m.default_locale} has no _locales folder`);
for (const c of locales) {
  let msgs = {};
  try { msgs = JSON.parse(readFileSync(join(locDir, c, 'messages.json'), 'utf8')); } catch { sfail(`_locales/${c}/messages.json is not valid JSON`); continue; }
  for (const k of used) if (!msgs[k]?.message) sfail(`_locales/${c} is missing ${k}`);
  if ((msgs.extName?.message || '').length > 75) sfail(`_locales/${c} name is longer than 75 characters`);
  if ((msgs.extDescription?.message || '').length > 132) sfail(`_locales/${c} summary is longer than 132 characters`);
}
if ((m.short_name || '').length > 12) sfail('short_name is longer than 12 characters');
if (m.commands && Object.values(m.commands).some((c) => c.description && !/^__MSG_\w+__$/.test(c.description))) sfail('Shortcut descriptions should come from _locales so they are translated');

// Icons exist at the sizes they claim (PNG width and height from the IHDR header).
const pngSize = (f) => { const b = readFileSync(join(ROOT, f)); return b.toString('ascii', 1, 4) === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };
for (const [size, f] of [...Object.entries(m.icons || {}), ...Object.entries(m.action?.default_icon || {})]) {
  let wh = null;
  try { wh = pngSize(f); } catch { sfail(`Icon ${f} is missing`); continue; }
  if (!wh || wh[0] !== +size || wh[1] !== +size) sfail(`Icon ${f} should be ${size}x${size} PNG, is ${wh ? wh.join('x') : 'not a PNG'}`);
}
if (!m.icons?.['128']) sfail('A 128x128 icon is required by the stores');

// Every file the manifest points at is in the package.
const KEEP = (pack.match(/const KEEP = \[([^\]]+)\]/) || [])[1]?.match(/'([^']+)'/g)?.map((x) => x.slice(1, -1)) || [];
const refs = [m.background?.service_worker, m.action?.default_popup, m.options_ui?.page, m.side_panel?.default_path?.split('?')[0], ...Object.values(m.icons || {})].filter(Boolean);
for (const r of refs) {
  if (!KEEP.some((k) => r === k || r.startsWith(`${k}/`))) sfail(`${r} is not copied into the package by scripts/pack.mjs`);
  try { statSync(join(ROOT, r)); } catch { sfail(`${r} does not exist`); }
}
if (KEEP.some((k) => /^(tests|docs|scripts|node_modules|dist|\.)/.test(k))) sfail('The package must not include tests, docs, scripts or build output');

// No stray files that reviewers flag: source maps, OS clutter, archives, keys.
const stray = [];
const walkAll = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walkAll(p); else if (/\.(map|pem|crx|zip|log)$|^\.DS_Store$|^Thumbs\.db$|^desktop\.ini$|^\.env/.test(n)) stray.push(relative(ROOT, p)); } };
for (const k of KEEP) { try { if (statSync(join(ROOT, k)).isDirectory()) walkAll(join(ROOT, k)); } catch { /* optional folder */ } }
if (stray.length) sfail(`Files that should not ship: ${stray.join(', ')}`);

// Pages load only their own scripts and styles.
const pages = [];
const walkHtml = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walkHtml(p); else if (n.endsWith('.html')) pages.push(p); } };
walkHtml(join(ROOT, 'src'));
for (const p of pages) {
  const html = readFileSync(p, 'utf8');
  if (/<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(html)) sfail(`${relative(ROOT, p)} has an inline script, which MV3 blocks`);
  if (/<(script|link)[^>]+(src|href)=["'](https?:)?\/\//.test(html)) sfail(`${relative(ROOT, p)} loads a script or style from another site`);
  if (/\son[a-z]+=["']/.test(html)) sfail(`${relative(ROOT, p)} has an inline event handler, which MV3 blocks`);
}

// Third-party code ships with its licence.
for (const lic of ['vendor/gpt-tokenizer-LICENSE.txt', 'fonts/OFL.txt']) { try { statSync(join(ROOT, lic)); } catch { sfail(`${lic} is missing`); } }

// The Firefox build declares its id, minimum version and data collection.
if (!/gecko:\s*\{[\s\S]*?id:[\s\S]*?strict_min_version[\s\S]*?data_collection_permissions/.test(pack)) sfail('The Firefox build must set gecko id, strict_min_version and data_collection_permissions');

if (!store.length) pass('Store policy: no key or update_url, every permission used, all languages complete, icons at their sizes, package holds only what it needs, no inline or remote scripts, licences included');

// ---------- vendored code ----------

const VENDOR = { 'vendor/o200k.js': '67462841752fe18208ab505f809318f0a5190997e5db940f99fa8833202a825e' };
for (const [file, hash] of Object.entries(VENDOR)) {
  const got = createHash('sha256').update(readFileSync(join(ROOT, file))).digest('hex');
  if (got !== hash) fail(`${file} does not match its recorded SHA-256 (gpt-tokenizer 4.1.2)`);
  else pass(`${file} matches its pinned SHA-256`);
  const src = readFileSync(join(ROOT, file), 'utf8');
  if (/\beval\s*\(|new Function\s*\(|\bfetch\s*\(|XMLHttpRequest|importScripts/.test(src)) fail(`${file} contains eval or network code`);
}

// ---------- report ----------

for (const p of passes) console.log(`  pass  ${p}`);
for (const p of problems) console.log(`  FAIL  ${p}`);
console.log(problems.length ? `\n${problems.length} problem(s)` : `\nAll ${passes.length} checks passed`);
process.exit(problems.length ? 1 : 0);
