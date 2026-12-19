// Builds the files to publish: node scripts/pack.mjs
//   dist/tokenpulse-<version>.zip            the extension for the Chrome, Edge and Opera stores
//                                           (no manifest key: each store gives its own id)
//   dist/tokenpulse-<version>-unpacked.zip   the same with the key and the companion, for "Load unpacked"
//   dist/tokenpulse-companion.zip            the companion for coding agents
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const KEEP = ['manifest.json', 'LICENSE', 'PRIVACY.md', 'src', 'icons', 'images', 'fonts', 'vendor'];
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
const v = manifest.version;

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST);

function build(name, edit, extra = []) {
  const dir = join(DIST, name);
  mkdirSync(dir);
  for (const f of [...KEEP, ...extra]) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  edit(m);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');
  execFileSync('zip', ['-qrX', join(DIST, `${name}.zip`), '.'], { cwd: dir });
  rmSync(dir, { recursive: true });
}

build(`tokenpulse-${v}`, (m) => { delete m.key; });
build(`tokenpulse-${v}-unpacked`, () => {}, ['companion']);

const comp = join(DIST, 'tokenpulse-companion');
mkdirSync(comp);
cpSync(join(ROOT, 'companion'), join(comp, 'companion'), { recursive: true });
cpSync(join(ROOT, 'LICENSE'), join(comp, 'LICENSE'));
execFileSync('zip', ['-qrX', join(DIST, 'tokenpulse-companion.zip'), '.'], { cwd: comp });
rmSync(comp, { recursive: true });

console.log(execFileSync('ls', ['-l', DIST]).toString());
