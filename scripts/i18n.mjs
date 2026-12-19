// Translations: lists every string the code marks for translation and checks each language's
// table in src/i18n against it.
//
//   node scripts/i18n.mjs            check every table (exit 1 on a missing string or a bad placeholder)
//   node scripts/i18n.mjs keys       print the English strings as JSON, for translators
//   node scripts/i18n.mjs missing xx print the strings language xx lacks, as JSON
//
// A string is marked with tr('…'), N_('…') or trn(n, '…', '…') in the code, or data-i18n in a page.
// The English is the key, and $1, $2 … are the values filled in, which every translation keeps.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const TABLES = join(SRC, 'i18n');

const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

const Q = "'((?:[^'\\\\]|\\\\.)*)'";
const unq = (s) => s.replace(/\\(.)/g, (m, c) => (c === 'n' ? '\n' : c));

export function keys() {
  const out = new Set();
  for (const f of walk(SRC)) {
    const text = readFileSync(f, 'utf8');
    if (f.endsWith('.js')) {
      for (const m of text.matchAll(new RegExp(`\\b(?:tr|N_)\\(\\s*${Q}`, 'g'))) out.add(unq(m[1]));
      for (const m of text.matchAll(new RegExp(`\\btrn\\([^,]+,\\s*${Q},\\s*${Q}`, 'g'))) { out.add(unq(m[1])); out.add(unq(m[2])); }
    } else if (f.endsWith('.html')) {
      for (const m of text.matchAll(/<(\w+)[^>]*\sdata-i18n(?=[\s>])[^>]*>([^<]+)</g)) out.add(m[2].trim());
      for (const m of text.matchAll(/<[^>]*\stitle="([^"]+)"[^>]*\sdata-i18n-title/g)) out.add(m[1]);
      for (const m of text.matchAll(/<[^>]*\saria-label="([^"]+)"[^>]*\sdata-i18n-label/g)) out.add(m[1]);
      for (const m of text.matchAll(/<title>([^<]+)<\/title>/g)) out.add(m[1].trim());
    }
  }
  // Names and bare placeholders stay as they are in every language.
  return [...out].filter((k) => /\p{L}/u.test(k.replace(/\$\d/g, '')) && !KEEP.has(k)).sort();
}

const KEEP = new Set(['TokenPulse', 'Gemini CLI']);

const holes = (s) => [...new Set(String(s).match(/\$\d/g) || [])].sort().join(',');

export function check(code, all = keys()) {
  const file = join(TABLES, `${code}.json`);
  const table = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const missing = [];
  const bad = [];
  for (const k of all) {
    const v = table[k];
    if (v == null || v === '') { missing.push(k); continue; }
    const forms = typeof v === 'object' ? Object.values(v) : [v];
    for (const f of forms) {
      // A plural form may drop $1 (the count) where the language says "one" in words.
      const want = holes(k).split(',').filter((h) => h && !(typeof v === 'object' && h === '$1'));
      const have = holes(f).split(',').filter(Boolean);
      if (want.some((h) => !have.includes(h)) || have.some((h) => !holes(k).includes(h))) bad.push(k);
    }
  }
  const extra = Object.keys(table).filter((k) => !all.includes(k));
  return { missing, bad: [...new Set(bad)], extra };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, arg] = process.argv.slice(2);
  const all = keys();
  if (mode === 'keys') { console.log(JSON.stringify(all, null, 2)); process.exit(0); }
  if (mode === 'missing') { console.log(JSON.stringify(check(arg, all).missing, null, 2)); process.exit(0); }
  // Every language offered in the picker needs a table here and a store name in _locales.
  const offered = [...readFileSync(join(SRC, 'lib/i18n.js'), 'utf8').matchAll(/^\s*\['(\w+)', '/gm)].map((m) => m[1]).filter((c) => c !== 'en');
  const tables = existsSync(TABLES) ? readdirSync(TABLES).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)) : [];
  const codes = [...new Set([...offered, ...tables])];
  let fail = false;
  for (const c of codes) {
    const m = join(ROOT, '_locales', c, 'messages.json');
    const msg = existsSync(m) ? JSON.parse(readFileSync(m, 'utf8')) : {};
    const name = msg.extName?.message || '';
    const desc = msg.extDescription?.message || '';
    if (!offered.includes(c) || !name || name.length > 75 || !desc || desc.length > 132) {
      fail = true;
      console.log(`FAIL ${c}: ${!offered.includes(c) ? 'not offered in the language picker' : `_locales/${c}/messages.json needs extName (at most 75) and extDescription (at most 132)`}`);
    }
  }
  console.log(`${all.length} strings`);
  for (const c of codes.sort()) {
    const r = check(c, all);
    const ok = !r.missing.length && !r.bad.length;
    if (!ok) fail = true;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${c}: ${all.length - r.missing.length}/${all.length}${r.bad.length ? `, placeholders wrong in ${r.bad.length}: ${r.bad.slice(0, 3).map((x) => JSON.stringify(x)).join(' ')}` : ''}${r.extra.length ? `, ${r.extra.length} unused` : ''}`);
  }
  process.exit(fail ? 1 : 0);
}
