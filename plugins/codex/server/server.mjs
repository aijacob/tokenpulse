#!/usr/bin/env node
// TokenPulse for Codex: a local MCP server. Codex starts it and talks to it on stdin and stdout.
// It opens no network connections. What it answers is in answers.mjs.

import { createInterface } from 'node:readline';
import { Refused, handle } from './answers.mjs';

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
let open = 0, ended = false;
const rl = createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  if (line.length > 256 * 1024) return send({ id: null, error: { code: -32600, message: 'Request too large' } });
  let m;
  try { m = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'Parse error' } }); }
  if (!m || typeof m !== 'object' || typeof m.method !== 'string') return;
  if (m.id === undefined || m.id === null) return; // a notification needs no answer
  open++;
  try { send({ id: m.id, result: await handle(m.method, m.params) }); } catch (e) {
    send({ id: m.id, error: e instanceof Refused ? { code: e.code, message: e.message } : { code: -32603, message: 'Internal error' } });
  }
  if (!--open && ended) process.exit(0);
});
rl.on('close', () => { ended = true; if (!open) process.exit(0); });
