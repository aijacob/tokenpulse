#!/usr/bin/env node
// Installs (or removes) the TokenPulse companion for Chrome, Edge, Brave, Chromium and Arc.
//
//   node companion/install.mjs                      install for every browser found
//   node companion/install.mjs --extension-id <id>  also allow another TokenPulse id (e.g. a store build)
//   node companion/install.mjs --uninstall          remove it again
//
// It copies the companion into your user folder, writes the host manifest that tells the browser
// which program to start, and on Windows adds the per-user registry key the browser looks up.
// Only the listed TokenPulse extension ids may start it. Nothing needs administrator rights.

import { mkdirSync, writeFileSync, copyFileSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOST = 'com.oldport.tokenpulse';
// The id fixed by TokenPulse's manifest key (GitHub install), then the Chrome Web Store, Edge Add-ons
// and Opera add-ons ids.
const DEFAULT_IDS = ['dihlnjgcppnbkmbhdhcbnneidlmdihae', 'mbbiehiphkomdoponnegoibdjfjkbfpm', 'lkagoedebhhngphdhlhcfbmfajbkpfap', 'flgaohkjlbcfapledljnfmccbjegfbka'];
const FIREFOX_ID = 'tokenpulse@oldport.ae';
const FILES = ['host.mjs', 'summary.mjs', 'readers.mjs', 'codex-limits.mjs'];
const here = dirname(fileURLToPath(import.meta.url));
const home = homedir();

const args = process.argv.slice(2);
const uninstall = args.includes('--uninstall');
const ids = [...DEFAULT_IDS];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--extension-id' && args[i + 1]) {
    const id = args[++i];
    if (!/^[a-p]{32}$/.test(id)) { console.error(`Not an extension id: ${id}`); process.exit(1); }
    if (!ids.includes(id)) ids.push(id);
  }
}

const [major] = process.versions.node.split('.').map(Number);
if (major < 18) { console.error('The TokenPulse companion needs Node.js 18 or newer.'); process.exit(1); }

function appDir() {
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'TokenPulse', 'companion');
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support', 'TokenPulse', 'companion');
  return join(process.env.XDG_DATA_HOME || join(home, '.local', 'share'), 'tokenpulse', 'companion');
}

function manifestDirs() {
  if (process.platform === 'darwin') {
    const base = join(home, 'Library', 'Application Support');
    return [
      ['Chrome', join(base, 'Google', 'Chrome')], ['Chrome Beta', join(base, 'Google', 'Chrome Beta')],
      ['Chromium', join(base, 'Chromium')], ['Edge', join(base, 'Microsoft Edge')],
      ['Brave', join(base, 'BraveSoftware', 'Brave-Browser')], ['Arc', join(base, 'Arc', 'User Data')],
    ].filter(([, d]) => existsSync(d)).map(([name, d]) => [name, join(d, 'NativeMessagingHosts')]);
  }
  const base = process.env.XDG_CONFIG_HOME || join(home, '.config');
  return [
    ['Chrome', join(base, 'google-chrome')], ['Chrome Beta', join(base, 'google-chrome-beta')],
    ['Chromium', join(base, 'chromium')], ['Edge', join(base, 'microsoft-edge')],
    ['Brave', join(base, 'BraveSoftware', 'Brave-Browser')],
  ].filter(([, d]) => existsSync(d)).map(([name, d]) => [name, join(d, 'NativeMessagingHosts')]);
}

// Firefox keeps native messaging hosts in its own places, with an extension id list instead of origins.
function firefoxDir() {
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support', 'Mozilla', 'NativeMessagingHosts');
  return join(home, '.mozilla', 'native-messaging-hosts');
}
const FIREFOX_KEY = 'HKCU\\Software\\Mozilla\\NativeMessagingHosts';

const WIN_KEYS = [
  ['Chrome', 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts'],
  ['Chromium', 'HKCU\\Software\\Chromium\\NativeMessagingHosts'],
  ['Edge', 'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts'],
  ['Brave', 'HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts'],
];

function install() {
  const dir = appDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const f of FILES) copyFileSync(join(here, f), join(dir, f));

  // A small launcher that runs the companion with this exact Node.js. Paths are quoted so that
  // characters the shell gives a meaning to (%, $, `, ') stay part of the path.
  const forCmd = (p) => `"${p.replace(/%/g, '%%')}"`;
  const forSh = (p) => `'${p.replace(/'/g, `'\\''`)}'`;
  let launcher;
  if (process.platform === 'win32') {
    launcher = join(dir, 'tokenpulse-host.cmd');
    writeFileSync(launcher, `@echo off\r\n${forCmd(process.execPath)} "%~dp0host.mjs"\r\n`);
  } else {
    launcher = join(dir, 'tokenpulse-host.sh');
    writeFileSync(launcher, `#!/bin/sh\nexec ${forSh(process.execPath)} ${forSh(join(dir, 'host.mjs'))}\n`);
    chmodSync(launcher, 0o755);
  }

  const manifest = {
    name: HOST,
    description: 'TokenPulse companion: reads Claude Code, Codex and Gemini CLI usage logs on this computer',
    path: launcher,
    type: 'stdio',
    allowed_origins: ids.map((id) => `chrome-extension://${id}/`),
  };
  const { allowed_origins: _, ...rest } = manifest;
  const firefox = { ...rest, allowed_extensions: [FIREFOX_ID] };
  const done = [];
  if (process.platform === 'win32') {
    const file = join(dir, `${HOST}.json`);
    writeFileSync(file, JSON.stringify(manifest, null, 2));
    for (const [name, key] of WIN_KEYS) {
      try {
        execFileSync('reg', ['add', `${key}\\${HOST}`, '/ve', '/t', 'REG_SZ', '/d', file, '/f'], { stdio: 'ignore' });
        done.push(name);
      } catch { /* that browser's key could not be written */ }
    }
    const ffFile = join(dir, `${HOST}.firefox.json`);
    writeFileSync(ffFile, JSON.stringify(firefox, null, 2));
    try {
      execFileSync('reg', ['add', `${FIREFOX_KEY}\\${HOST}`, '/ve', '/t', 'REG_SZ', '/d', ffFile, '/f'], { stdio: 'ignore' });
      done.push('Firefox');
    } catch { /* Firefox's key could not be written */ }
  } else {
    for (const [name, d] of manifestDirs()) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, `${HOST}.json`), JSON.stringify(manifest, null, 2));
      done.push(name);
    }
    if (existsSync(dirname(firefoxDir()))) {
      mkdirSync(firefoxDir(), { recursive: true });
      writeFileSync(join(firefoxDir(), `${HOST}.json`), JSON.stringify(firefox, null, 2));
      done.push('Firefox');
    }
  }
  console.log(`TokenPulse companion installed in ${dir}`);
  console.log(done.length ? `Registered for: ${done.join(', ')}` : 'No supported browser profile found. Open your browser once, then run this again.');
  console.log(`Allowed extension ids: ${[...ids, FIREFOX_ID].join(', ')}`);
  console.log('Go back to TokenPulse settings and click "Check the connection".');
}

function remove() {
  if (process.platform === 'win32') {
    for (const [, key] of [...WIN_KEYS, ['Firefox', FIREFOX_KEY]]) {
      try { execFileSync('reg', ['delete', `${key}\\${HOST}`, '/f'], { stdio: 'ignore' }); } catch { /* not there */ }
    }
  } else {
    for (const [, d] of manifestDirs()) rmSync(join(d, `${HOST}.json`), { force: true });
    rmSync(join(firefoxDir(), `${HOST}.json`), { force: true });
  }
  rmSync(appDir(), { recursive: true, force: true });
  console.log('TokenPulse companion removed.');
}

if (uninstall) remove(); else install();
