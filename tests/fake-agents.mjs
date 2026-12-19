import { writeFileSync } from 'node:fs';
const S = process.argv[2]; // a folder to use as a fake home
const now = Date.now(); const iso = (t) => new Date(t).toISOString();
// Claude Code: two sessions, one duplicated response, one sidechain replay
const cc = [];
for (let i = 0; i < 30; i++) {
  const t = now - (30 - i) * 7 * 60e3;
  cc.push({ type: 'user', timestamp: iso(t - 1000), sessionId: 's-oldport', cwd: '/Users/athul/oldport-site', message: { role: 'user', content: 'SECRET PROMPT TEXT do not leak' } });
  cc.push({ type: 'assistant', timestamp: iso(t), sessionId: 's-oldport', cwd: '/Users/athul/oldport-site', requestId: `req_${i}`, message: { id: `msg_${i}`, model: i % 3 ? 'claude-opus-5-5' : 'claude-sonnet-5-5', content: [{ type: 'text', text: 'SECRET REPLY TEXT' }], usage: { input_tokens: 1200, output_tokens: 800, cache_read_input_tokens: 40000, cache_creation_input_tokens: 3000 } } });
}
cc.push(cc[3]); // duplicate line
writeFileSync(`${S}/.claude/projects/-Users-athul-oldport-site/s-oldport.jsonl`, cc.map((x) => JSON.stringify(x)).join('\n'));
const side = [{ ...cc[5], isSidechain: true, requestId: 'req_side' }, { type: 'assistant', timestamp: iso(now - 5 * 60e3), sessionId: 's-oldport', isSidechain: true, cwd: '/Users/athul/oldport-site', requestId: 'r2', message: { id: 'msg_side_own', model: 'claude-haiku-5-5', usage: { input_tokens: 300, output_tokens: 100 } } }];
writeFileSync(`${S}/.claude/projects/-Users-athul-oldport-site/agent-side.jsonl`, side.map((x) => JSON.stringify(x)).join('\n'));
// Codex rollout
const cx = [{ type: 'session_meta', timestamp: iso(now - 3 * 3600e3), payload: { id: 'cx-1', cwd: '/home/athul/tokenpulse' } }, { type: 'turn_context', timestamp: iso(now - 3 * 3600e3), payload: { model: 'gpt-5.6-codex', cwd: '/home/athul/tokenpulse' } }];
let tot = { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 0 };
for (let i = 0; i < 12; i++) {
  const last = { input_tokens: 9000, cached_input_tokens: 6000, output_tokens: 1500, reasoning_output_tokens: 400, total_tokens: 10500 };
  tot = Object.fromEntries(Object.keys(tot).map((k) => [k, tot[k] + last[k]]));
  const t = now - (3 * 3600e3) + i * 10 * 60e3;
  cx.push({ type: 'response_item', timestamp: iso(t - 500), payload: { type: 'message', content: 'SECRET CODEX TEXT' } });
  cx.push({ type: 'event_msg', timestamp: iso(t), payload: { type: 'token_count', info: { total_token_usage: { ...tot }, last_token_usage: last }, rate_limits: { primary: { used_percent: 20 + i * 3, window_minutes: 300, resets_in_seconds: 7200 }, secondary: { used_percent: 41, window_minutes: 10080, resets_in_seconds: 300000 } } } });
  cx.push({ type: 'event_msg', timestamp: iso(t + 10), payload: { type: 'token_count', info: { total_token_usage: { ...tot }, last_token_usage: last } } }); // repeated snapshot
}
writeFileSync(`${S}/.codex/sessions/2026/12/18/rollout-2026-12-18T10-00-00-cx-1.jsonl`, cx.map((x) => JSON.stringify(x)).join('\n'));
// Gemini CLI session document
writeFileSync(`${S}/.gemini/tmp/abc123/chats/session-1.json`, JSON.stringify({ sessionId: 'g-1', projectRoot: '/Users/athul/oldport-media', startTime: iso(now - 7200e3), messages: [
  { id: 'm1', type: 'user', content: 'SECRET GEMINI', timestamp: iso(now - 7100e3) },
  { id: 'm2', type: 'gemini', model: 'gemini-3-pro', timestamp: iso(now - 7000e3), content: 'SECRET', tokens: { input: 5000, output: 900, cached: 1000, thoughts: 300, tool: 0, total: 6200 } },
] }));
// A stand-in for the Codex app server, so the companion's limit request can be tested offline.
import { mkdirSync, chmodSync } from 'node:fs';
mkdirSync(`${S}/bin`, { recursive: true });
writeFileSync(`${S}/bin/codex`, `#!/usr/bin/env node
const rl = require('readline').createInterface({ input: process.stdin });
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const at = () => Math.floor(Date.now() / 1000);
rl.on('line', (l) => { const m = JSON.parse(l);
  if (m.method === 'initialize') out({ id: m.id, result: {} });
  if (m.method === 'account/rateLimits/read') out({ id: m.id, result: { rateLimits: { limitId: 'codex', primary: { usedPercent: 62, windowDurationMins: 300, resetsAt: at() + 5400 }, secondary: { usedPercent: 44, windowDurationMins: 10080, resetsAt: at() + 3 * 86400 }, planType: 'plus' } } });
});
`);
chmodSync(`${S}/bin/codex`, 0o755);
