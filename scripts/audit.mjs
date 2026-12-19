#!/usr/bin/env node
// TokenPulse security self-audit. No dependencies, no network.
//
//   node scripts/audit.mjs
//
// Fails (exit 1) if the extension asks for more than it needs, could run injected markup,
// could talk to a server that is not an AI site, or keeps data where web pages can reach it.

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
const AI_HOSTS = ['claude.ai', 'chatgpt.com', 'chat.openai.com', 'gemini.google.com', 'grok.com', 'www.perplexity.ai', 'perplexity.ai', 'chat.deepseek.com', 'chat.mistral.ai', 'copilot.microsoft.com', 'www.kimi.com', 'kimi.com', 'www.kimi.ai', 'kimi.ai', 'cursor.com', 'www.cursor.com'];

if (m.manifest_version !== 3) fail('Manifest must be version 3');
const extra = (m.permissions || []).filter((p) => !ALLOWED_PERMISSIONS.has(p));
if (extra.length) fail(`Unexpected permissions: ${extra.join(', ')}`); else pass(`Permissions limited to ${[...ALLOWED_PERMISSIONS].join(', ')}`);
// The AI sites are granted at install so every AI works from the start; nothing else may be.
const hostOf = (o) => o.replace(/^https:\/\//, '').replace(/\/\*$/, '');
const badHosts = (m.host_permissions || []).filter((o) => !o.startsWith('https://') || !AI_HOSTS.includes(hostOf(o)));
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
if (/unsafe-(inline|eval)|wasm-unsafe|\bhttp:/.test(csp)) fail('CSP allows unsafe sources');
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
if (!m.key) fail('manifest.key missing: the companion needs a fixed extension id'); else pass('Fixed extension id, so the companion can trust exactly one extension');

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
