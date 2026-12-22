// What TokenPulse's MCP server answers: one read-only tool, `usage`, and the panel that draws it.
//
// The figures come from the companion's own readers (companion/ here is a copy of the repository's
// companion/, kept identical by scripts/audit.mjs): the coding agents' usage logs, numbers only, and
// the plan limits Codex itself reports.

import { readFileSync } from 'node:fs';
import { summarise } from './companion/summary.mjs';
import { readCodexLimits } from './companion/codex-limits.mjs';

const VERSION = '1.0.0';
const PANEL = 'ui://tokenpulse/panel.html';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MIN = 60_000;

const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// The browser extension's pace rules (src/lib/pace.js), kept equal by tests/plugin.mjs.
export function paceStatus(used, elapsed) {
  if (!Number.isFinite(used)) return 'unknown';
  if (used >= 100) return 'done';
  if (!Number.isFinite(elapsed) || elapsed < 3) return used >= 50 ? 'ahead' : 'unknown';
  const diff = used - elapsed;
  if (diff >= 5) return 'ahead';
  if (diff <= -10) return 'behind';
  return 'ontrack';
}
export const PACE_TEXT = { ahead: 'Ahead of pace', ontrack: 'On track', behind: 'Behind pace, room to spare', done: 'Limit reached', unknown: 'Too early to tell' };

export function duration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'now';
  const m = Math.round(ms / MIN);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}
const windowName = (mins) => (mins === 300 ? '5-hour' : mins === 10080 ? 'Weekly' : mins ? duration(mins * MIN) : 'Plan');

// One limit window as the panel shows it, or null once its reset has passed.
export function limitOf(w, now, label = null) {
  if (!w || (w.resetsAt !== null && w.resetsAt <= now)) return null;
  const length = w.windowMinutes ? w.windowMinutes * MIN : null;
  const elapsed = length && w.resetsAt !== null ? Math.min(100, Math.max(0, ((length - (w.resetsAt - now)) / length) * 100)) : null;
  return {
    name: `${label ? `${label}, ` : ''}${windowName(w.windowMinutes)}`,
    used: Math.round(w.usedPercent * 10) / 10,
    elapsed: elapsed === null ? null : Math.round(elapsed),
    resetsAt: w.resetsAt,
    pace: paceStatus(w.usedPercent, elapsed),
  };
}

async function usage() {
  const now = Date.now();
  const sum = summarise({ days: 7, projectNames: false });
  const today = dayOf(now);
  const agents = [];
  for (const a of Object.values(sum.agents)) {
    if (!a.found) continue;
    // Rows are [in, out, cacheRead, cacheWrite, messages, reasoning].
    const day = { sent: 0, cached: 0, received: 0 };
    for (const [k, r] of Object.entries(a.hours)) if (k.slice(0, 10) === today) { day.sent += r[0] + r[3]; day.cached += r[2]; day.received += r[1]; }
    agents.push({ name: a.name, today: day, week: { sent: a.total[0] + a.total[3], cached: a.total[2], received: a.total[1] } });
  }
  const asked = await readCodexLimits();
  const limits = [];
  let source = null, at = null;
  if (!asked.error && asked.main) {
    source = 'codex'; at = asked.at;
    for (const [s, label] of [[asked.main, null], ...asked.extra.map((x) => [x, x.name || x.id])]) for (const w of [s.primary, s.secondary]) { const l = limitOf(w, now, label); if (l) limits.push(l); }
  }
  if (!limits.length) {
    const log = Object.values(sum.agents).find((a) => a.limits)?.limits;
    if (log) { source = 'logs'; at = log.at; for (const w of [log.primary, log.secondary]) { const l = limitOf(w, now); if (l) limits.push(l); } }
  }
  return { generatedAt: now, limits, source: limits.length ? source : null, readAt: limits.length ? at : null, agents };
}

const n = (x) => (x < 1000 ? String(Math.round(x)) : x < 999_500 ? `${(x / 1000).toFixed(1).replace(/\.0$/, '')}k` : `${(x / 1e6).toFixed(1).replace(/\.0$/, '')}M`);
export function asText(u) {
  const out = u.limits.map((l) => `${l.name} limit: ${Math.floor(l.used)}% used${l.resetsAt ? `, resets in ${duration(l.resetsAt - u.generatedAt)}` : ''}. ${PACE_TEXT[l.pace]}.`);
  if (!u.limits.length) out.push('Codex has not reported any limits yet. Send a message in Codex, then ask again.');
  if (u.source === 'logs') out.push(`The limits are from Codex's log, ${duration(u.generatedAt - u.readAt)} old.`);
  for (const a of u.agents) out.push(`${a.name} today: ${n(a.today.sent)} tokens sent, ${n(a.today.cached)} re-read from cache, ${n(a.today.received)} received.`);
  return out.join('\n');
}

const TOOL = {
  name: 'usage',
  title: 'TokenPulse usage',
  description: 'The person\'s Codex plan limits (used, reset time, pace) and the tokens Codex and their other coding agents used today and in the last 7 days. Read only.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { title: 'TokenPulse usage', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { resourceUri: PANEL, visibility: ['model', 'app'] }, 'openai/ui': { entrypoints: [{ type: 'thread' }, { type: 'global' }] } },
};
const RESOURCE = { uri: PANEL, name: 'TokenPulse panel', mimeType: 'text/html;profile=mcp-app' };

export class Refused extends Error { constructor(code, message) { super(message); this.code = code; } }

export async function handle(method, params = {}) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[1],
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'tokenpulse', title: 'TokenPulse', version: VERSION },
      };
    case 'ping': return {};
    case 'tools/list': return { tools: [TOOL] };
    case 'resources/list': return { resources: [RESOURCE] };
    case 'resources/templates/list': return { resourceTemplates: [] };
    case 'resources/read':
      if (params?.uri !== PANEL) throw new Refused(-32002, 'Unknown resource');
      return { contents: [{ uri: PANEL, mimeType: RESOURCE.mimeType, text: readFileSync(new URL('./panel.html', import.meta.url), 'utf8'), _meta: { ui: { prefersBorder: false } } }] };
    case 'tools/call': {
      if (params?.name !== TOOL.name) throw new Refused(-32602, 'Unknown tool');
      try {
        const u = await usage();
        return { content: [{ type: 'text', text: asText(u) }], structuredContent: u };
      } catch { return { isError: true, content: [{ type: 'text', text: 'TokenPulse could not read the usage logs on this computer.' }] }; }
    }
    default: throw new Refused(-32601, 'Method not found');
  }
}
