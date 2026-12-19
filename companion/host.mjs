#!/usr/bin/env node
// TokenPulse companion: a Chrome native messaging host.
//
// Chrome starts this program only when the TokenPulse extension asks for it, and only TokenPulse
// may: the host manifest lists its extension id and nothing else. It speaks Chrome's native
// messaging format on stdin and stdout (a 4-byte length, then JSON). It opens no network
// connections and writes nothing but its own cache.
//
// Requests it understands, and nothing else:
//   { type: 'hello' }                                  version and which agents are on this computer
//   { type: 'summary', days: 1-90, projectNames: bool } token usage from the agents' logs
//   { type: 'activity' }                               when each agent last wrote a log
//   { type: 'codex-limits' }                           Codex plan limits, asked of the Codex app

import { summarise, activity, detect } from './summary.mjs';
import { readCodexLimits } from './codex-limits.mjs';

const VERSION = '1.0.0';
const MAX_IN = 64 * 1024;
const MAX_OUT = 1000 * 1024; // Chrome's limit for host-to-extension messages is 1 MB

function write(obj) {
  let json = JSON.stringify(obj);
  if (Buffer.byteLength(json) > MAX_OUT) json = JSON.stringify({ ok: false, error: 'response-too-large' });
  const body = Buffer.from(json, 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

async function handle(msg) {
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return { ok: false, error: 'bad-request' };
  switch (msg.type) {
    case 'hello':
      return { ok: true, version: VERSION, platform: process.platform, node: process.versions.node, agents: detect() };
    case 'summary': {
      const days = Number.isInteger(msg.days) ? Math.min(90, Math.max(1, msg.days)) : 30;
      const projectNames = msg.projectNames !== false;
      return { ok: true, version: VERSION, summary: summarise({ days, projectNames }) };
    }
    case 'activity':
      return { ok: true, version: VERSION, activity: activity() };
    case 'codex-limits':
      return { ok: true, version: VERSION, limits: await readCodexLimits() };
    default:
      return { ok: false, error: 'unknown-request' };
  }
}

let buf = Buffer.alloc(0);
let busy = Promise.resolve();
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4) {
    const len = buf.readUInt32LE(0);
    if (len > MAX_IN) { write({ ok: false, error: 'request-too-large' }); process.exit(1); }
    if (buf.length < 4 + len) break;
    const body = buf.subarray(4, 4 + len).toString('utf8');
    buf = buf.subarray(4 + len);
    let msg = null;
    try { msg = JSON.parse(body); } catch { msg = null; }
    busy = busy.then(() => handle(msg)).then(write, () => write({ ok: false, error: 'internal' }));
  }
});
process.stdin.on('end', () => { busy.then(() => process.exit(0)); });
