// Builds the edition of the plugin for Anthropic's plugin directory from plugins/claude-code.
//   node scripts/directory-plugin.mjs           copies the shared files
//   node scripts/directory-plugin.mjs --check   says which ones differ, and changes nothing
// The two editions differ only in Switch AI (hooks/switch.tsx, and handoff.ts, which only the full one
// has), the README and the tests. The directory does not list plugins that read the conversation.

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FROM = join(ROOT, 'plugins', 'claude-code'), TO = join(ROOT, 'plugins', 'claude-directory');

export const SHARED = [
  '.claude-plugin/plugin.json', '.claude-plugin/icon.png', 'LICENSE', 'types/index.d.ts',
  'hooks/hooks.json', 'hooks/register.tsx', 'hooks/figures.ts', 'hooks/peak.ts', 'hooks/state.ts', 'hooks/tasks.ts',
];

export const differing = () => SHARED.filter((f) => {
  try { return !readFileSync(join(FROM, f)).equals(readFileSync(join(TO, f))); } catch { return true; }
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const old = differing();
  if (process.argv.includes('--check')) {
    if (old.length) { console.error(`Out of date, run node scripts/directory-plugin.mjs: ${old.join(', ')}`); process.exit(1); }
    console.log('The directory edition matches.');
  } else {
    for (const f of old) { mkdirSync(dirname(join(TO, f)), { recursive: true }); copyFileSync(join(FROM, f), join(TO, f)); }
    console.log(old.length ? `Copied ${old.join(', ')}` : 'Nothing to copy.');
  }
}
