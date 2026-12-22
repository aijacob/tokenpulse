// Asks the Codex app installed on this computer for your plan's rate limits.
//
// Codex ships a local "app-server" that answers JSON-RPC on stdin and stdout. TokenPulse starts it
// read-only with approvals off, asks one question (account/rateLimits/read) and stops it. Codex
// uses its own stored sign-in; TokenPulse never sees or touches it.

import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normaliseWindow } from './summary.mjs';

const TIMEOUT_MS = 15000;

function codexCommand() {
  // On Windows, npm installs Codex as codex.cmd, which Node can only start through the shell.
  // The command line is fixed text with no outside input in it.
  if (process.platform === 'win32') return { cmd: 'codex -s read-only -a never app-server', args: [], shell: true };
  return { cmd: 'codex', args: ['-s', 'read-only', '-a', 'never', 'app-server'], shell: false };
}

export function readCodexLimits() {
  return new Promise((resolve) => {
    const { cmd, args, shell } = codexCommand();
    let child;
    try {
      // Windows looks for a program in the current folder before PATH. Start in the companion's own
      // folder and turn that lookup off, so a stray codex.cmd or codex.exe is never run instead.
      child = spawn(cmd, args, {
        shell, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
        cwd: dirname(fileURLToPath(import.meta.url)),
        env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' },
      });
    } catch (e) {
      return resolve({ error: 'codex-not-found' });
    }
    let buf = '';
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch { /* already closed */ }
      try { child.kill(); } catch { /* already gone */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish({ error: 'timeout' }), TIMEOUT_MS);
    const send = (msg) => { try { child.stdin.write(`${JSON.stringify(msg)}\n`); } catch { finish({ error: 'codex-closed' }); } };

    child.on('error', () => finish({ error: 'codex-not-found' }));
    child.on('exit', () => finish({ error: 'codex-exited' }));
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (buf.length > 4 * 1024 * 1024) return finish({ error: 'too-large' });
      let i;
      while ((i = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 1) {
          if (msg.error) return finish({ error: 'codex-init-failed' });
          send({ method: 'initialized', params: {} });
          send({ id: 2, method: 'account/rateLimits/read', params: {} });
        } else if (msg.id === 2) {
          if (msg.error) return finish({ error: 'codex-limits-failed' });
          return finish(normalise(msg.result));
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'tokenpulse', version: '1.0.0' } } });
  });
}

function snapshot(s, now) {
  if (!s || typeof s !== 'object') return null;
  return {
    id: typeof (s.limitId ?? s.limit_id) === 'string' ? (s.limitId ?? s.limit_id).slice(0, 60) : null,
    name: typeof (s.limitName ?? s.limit_name) === 'string' ? (s.limitName ?? s.limit_name).slice(0, 60) : null,
    primary: normaliseWindow(s.primary, now),
    secondary: normaliseWindow(s.secondary, now),
    reached: typeof (s.rateLimitReachedType ?? s.rate_limit_reached_type) === 'string' ? (s.rateLimitReachedType ?? s.rate_limit_reached_type).slice(0, 40) : null,
    plan: typeof (s.planType ?? s.plan_type) === 'string' ? (s.planType ?? s.plan_type).slice(0, 30) : null,
    credits: s.credits && typeof s.credits === 'object'
      ? { has: !!s.credits.hasCredits, unlimited: !!s.credits.unlimited, balance: typeof s.credits.balance === 'string' ? s.credits.balance.slice(0, 20) : null }
      : null,
  };
}

function normalise(result) {
  const now = Date.now();
  if (!result || typeof result !== 'object') return { error: 'empty' };
  const main = snapshot(result.rateLimits ?? result.rate_limits, now);
  const extra = [];
  const by = result.rateLimitsByLimitId ?? result.rate_limits_by_limit_id;
  if (by && typeof by === 'object') {
    for (const [k, v] of Object.entries(by).slice(0, 10)) {
      const s = snapshot(v, now);
      if (s && (s.primary || s.secondary) && k !== main?.id) extra.push({ ...s, id: s.id || k.slice(0, 60) });
    }
  }
  return { source: 'codex-app', at: now, main, extra };
}
