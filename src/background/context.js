// What Claude actually reads on each turn of a claude.ai chat, beyond the text on the page.
//
// claude.ai's own conversation endpoint lists every message on the current branch with its
// tool calls and results, pasted attachments and uploaded images, and the chat's project. Here it
// is read with the browser's existing sign-in, counted with the o200k tokenizer, and dropped: only
// the totals are kept, in memory, for the chat that is open. Nothing is stored or sent anywhere.
//
// Context window sizes for claude.ai come from support.claude.com/en/articles/8606394, image
// token sizes from platform.claude.com/docs/en/build-with-claude/vision, and which models keep
// earlier thinking in context from platform.claude.com/docs/en/build-with-claude/extended-thinking.
// Claude's own system prompt and tool definitions are not visible, so they are never counted.

import { countTokens } from '../../vendor/o200k.js';
import { request } from './net.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cache = new Map();
const CACHE_MAX = 20;

// "claude-opus-5-5" -> { family: 'opus', major: 5, minor: 5 }
export function parseModel(id) {
  const m = String(id || '').toLowerCase().match(/(fable|mythos|opus|sonnet|haiku)[-_ ]?(\d+)(?:[-_.](\d{1,2}))?(?!\d)/);
  if (!m) return null;
  return { family: m[1], major: Number(m[2]), minor: m[3] ? Number(m[3]) : 0 };
}

const NAMES = { fable: 'Fable', mythos: 'Mythos', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };
export function modelName(p) {
  return p ? `${NAMES[p.family]} ${p.major}${p.minor ? `.${p.minor}` : ''}` : null;
}

// claude.ai chat context windows by model, as support.claude.com lists them (December 2026).
// Sonnet 4.6 has 500K on Team and Enterprise only; elsewhere, and for every other model, 200K.
export function contextWindow(p, plan) {
  if (!p) return null;
  const v = p.major + p.minor / 10;
  const is = (fam, ver) => p.family === fam && Math.abs(v - ver) < 0.01;
  if (is('fable', 5.2) || is('fable', 5.1) || is('opus', 5.5) || is('opus', 5) || is('sonnet', 5.5) || is('sonnet', 5) || is('haiku', 5.5)) return 1_000_000;
  if (is('fable', 5) || is('opus', 4.8) || is('opus', 4.7) || is('opus', 4.6)) return 500_000;
  if (is('sonnet', 4.6)) return /team|enterprise/i.test(plan || '') ? 500_000 : 200_000;
  if (p.family === 'mythos') return null; // not offered in claude.ai chat
  return 200_000;
}

// Claude Opus 4.5, Claude 4.6 and later keep earlier turns' thinking in context; Sonnet 4.5,
// Haiku 4.5 and earlier models drop it.
function keepsThinking(p) {
  if (!p) return true;
  const v = p.major + p.minor / 10;
  if (p.major >= 5) return true;
  if (p.family === 'opus' && v >= 4.5) return true;
  return v >= 4.6;
}

// High-resolution image handling applies to Claude 4.7 and later models.
function highResImages(p) {
  if (!p) return true;
  return p.major >= 5 || p.major + p.minor / 10 >= 4.7;
}

export function imageTokens(width, height, p) {
  const w0 = Number(width), h0 = Number(height);
  if (!(w0 > 0 && h0 > 0)) return 0;
  const hi = highResImages(p);
  const maxEdge = hi ? 2576 : 1568;
  const cap = hi ? 4784 : 1568;
  const scale = Math.min(1, maxEdge / Math.max(w0, h0));
  const w = Math.round(w0 * scale), h = Math.round(h0 * scale);
  return Math.min(cap, Math.ceil(w / 28) * Math.ceil(h / 28));
}

const count = (s) => (typeof s === 'string' && s ? countTokens(s) : 0);

function blockText(b) {
  if (!b || typeof b !== 'object') return '';
  if (typeof b.text === 'string') return b.text;
  if (Array.isArray(b.content)) return b.content.map(blockText).join('\n');
  return '';
}

// Only the messages on the branch that is showing: from the current leaf back to the start.
function branch(conv) {
  const msgs = Array.isArray(conv.chat_messages) ? conv.chat_messages : [];
  const byId = new Map(msgs.map((m) => [m.uuid, m]));
  const leaf = byId.get(conv.current_leaf_message_uuid);
  if (!leaf) return msgs;
  const out = [];
  const seen = new Set();
  for (let m = leaf; m && !seen.has(m.uuid); m = byId.get(m.parent_message_uuid)) {
    seen.add(m.uuid);
    out.push(m);
  }
  return out.reverse();
}

export function countConversation(conv, project, docs, plan) {
  const p = parseModel(conv.model);
  const keep = keepsThinking(p);
  const parts = { you: 0, claude: 0, thinking: 0, tools: 0, attachments: 0, images: 0, project: 0 };
  let uncounted = 0, imagesN = 0, attachN = 0, toolsN = 0;
  const list = branch(conv);
  for (const m of list) {
    const mine = m.sender === 'human';
    const blocks = Array.isArray(m.content) && m.content.length ? m.content : [{ type: 'text', text: m.text }];
    for (const b of blocks) {
      if (b?.type === 'text') parts[mine ? 'you' : 'claude'] += count(b.text);
      else if (b?.type === 'thinking') { if (keep) parts.thinking += count(b.thinking); }
      else if (b?.type === 'tool_use') { parts.tools += count(b.name) + count(JSON.stringify(b.input ?? {})); toolsN += 1; }
      else if (b?.type === 'tool_result') parts.tools += count(blockText(b));
    }
    for (const a of Array.isArray(m.attachments) ? m.attachments : []) {
      parts.attachments += count(a?.extracted_content);
      attachN += 1;
    }
    for (const f of Array.isArray(m.files) ? m.files : []) {
      const asset = f?.original_asset || f?.preview_asset;
      if (f?.file_kind === 'image' && asset?.image_width) { parts.images += imageTokens(asset.image_width, asset.image_height, p); imagesN += 1; }
      else uncounted += 1;
    }
  }
  if (project) parts.project += count(project.prompt_template);
  for (const d of Array.isArray(docs) ? docs : []) parts.project += count(d?.content);
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  const window = contextWindow(p, plan);
  return {
    total, parts, messages: list.length, images: imagesN, attachments: attachN, toolCalls: toolsN,
    uncountedFiles: uncounted, model: modelName(p), modelId: typeof conv.model === 'string' ? conv.model.slice(0, 80) : null, window,
    percent: window ? Math.min(100, (total / window) * 100) : null,
    project: project ? { name: typeof project.name === 'string' ? project.name.slice(0, 80) : null, docs: Array.isArray(docs) ? docs.length : 0 } : null,
    at: Date.now(),
  };
}

export async function claudeContext(orgId, conversationId, plan) {
  if (!UUID.test(orgId || '') || !UUID.test(conversationId || '')) return null;
  const path = `/api/organizations/${orgId}/chat_conversations/${conversationId}?tree=True&rendering_mode=messages&render_all_tools=true`;
  const res = await request('claude', [{ method: 'GET', path }]);
  const conv = res[path]?.json;
  if (!conv || !Array.isArray(conv.chat_messages)) return null;

  const key = `${conversationId}|${conv.current_leaf_message_uuid}|${conv.updated_at}`;
  if (cache.has(key)) return cache.get(key);

  let project = null, docs = null;
  if (UUID.test(conv.project_uuid || '')) {
    const pp = `/api/organizations/${orgId}/projects/${conv.project_uuid}`;
    const dp = `${pp}/docs`;
    const r = await request('claude', [{ method: 'GET', path: pp }, { method: 'GET', path: dp }]);
    project = r[pp]?.json || null;
    docs = Array.isArray(r[dp]?.json) ? r[dp].json : null;
  }
  const out = countConversation(conv, project, docs, plan);
  cache.set(key, out);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return out;
}
