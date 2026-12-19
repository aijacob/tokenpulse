// Builds the files to publish: node scripts/pack.mjs
//   dist/tokenpulse-<version>.zip            the extension for the Chrome, Edge and Opera stores
//                                           (no manifest key: each store gives its own id)
//   dist/tokenpulse-<version>-unpacked.zip   the same with the key and the companion, for "Load unpacked"
//   dist/tokenpulse-<version>-firefox.zip    the Firefox build for addons.mozilla.org
//   dist/tokenpulse-companion.zip            the companion for coding agents
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const KEEP = ['manifest.json', '_locales', 'LICENSE', 'PRIVACY.md', 'src', 'icons', 'images', 'fonts', 'vendor'];
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
const v = manifest.version;

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST);

function build(name, edit, extra = []) {
  const dir = join(DIST, name);
  mkdirSync(dir);
  for (const f of [...KEEP, ...extra]) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  // Opera's store accepts only files with known extensions.
  renameSync(join(dir, 'LICENSE'), join(dir, 'LICENSE.txt'));
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  edit(m);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');
  execFileSync('zip', ['-qrX', join(DIST, `${name}.zip`), '.'], { cwd: dir });
  rmSync(dir, { recursive: true });
}

build(`tokenpulse-${v}`, (m) => { delete m.key; });
build(`tokenpulse-${v}-unpacked`, () => {}, ['companion']);

// Firefox: an event page instead of a service worker, its own add-on id, a sidebar instead of
// Chrome's side panel, and the data collection declaration addons.mozilla.org asks for.
build(`tokenpulse-${v}-firefox`, (m) => {
  delete m.key;
  delete m.minimum_chrome_version;
  delete m.side_panel;
  m.permissions = m.permissions.filter((p) => p !== 'sidePanel');
  m.background = { scripts: [m.background.service_worker], type: 'module' };
  m.sidebar_action = { default_panel: 'src/ui/panel.html?side=1', default_title: 'TokenPulse', default_icon: m.action.default_icon, open_at_install: false };
  m.browser_specific_settings = {
    gecko: {
      id: 'tokenpulse@oldport.ae',
      strict_min_version: '128.0',
      data_collection_permissions: { required: ['none'] },
    },
  };
});

const comp = join(DIST, 'tokenpulse-companion');
mkdirSync(comp);
cpSync(join(ROOT, 'companion'), join(comp, 'companion'), { recursive: true });
cpSync(join(ROOT, 'LICENSE'), join(comp, 'LICENSE'));
execFileSync('zip', ['-qrX', join(DIST, 'tokenpulse-companion.zip'), '.'], { cwd: comp });
rmSync(comp, { recursive: true });

console.log(execFileSync('ls', ['-l', DIST]).toString());
