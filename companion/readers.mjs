// Readers for the usage logs coding agents write on this computer.
//
// Each reader opens only its agent's own folder, parses one line at a time, and keeps only
// numbers, model names, timestamps, session ids and the last folder name of the project.
// Prompts, code and replies are in those files too; they are never kept or returned.

import { readdirSync, statSync, readFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import zlib from 'node:zlib';

const HOME = homedir();
const MAX_FILE_BYTES = 256 * 1024 * 1024;

const n = (v) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.max(0, Math.trunc(+v)) : 0);
const pad = (x) => String(x).padStart(2, '0');
export const hourKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}`;
};
const cleanName = (s, max = 80) => (typeof s === 'string' ? s.replace(/[^\w .@:+/-]/g, '').slice(0, max) : null);
const projectName = (cwd) => (typeof cwd === 'string' && cwd ? cleanName(basename(cwd.replace(/[\\/]+$/, '')), 60) : null);

function walk(dir, test, out = [], depth = 0) {
  if (depth > 8) return out;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isSymbolicLink()) continue; // never follow links out of the agent's folder
    if (e.isDirectory()) walk(p, test, out, depth + 1);
    else if (e.isFile() && test(e.name)) out.push(p);
  }
  return out;
}

function readText(path) {
  const st = statSync(path);
  if (st.size > MAX_FILE_BYTES) return null;
  const buf = readFileSync(path);
  if (path.endsWith('.zst')) {
    if (typeof zlib.zstdDecompressSync !== 'function') return null;
    // A small compressed file can unpack to any size, so the same limit applies to what comes out.
    try { return zlib.zstdDecompressSync(buf, { maxOutputLength: MAX_FILE_BYTES }).toString('utf8'); } catch { return null; }
  }
  return buf.toString('utf8');
}

function* lines(text) {
  let i = 0;
  while (i < text.length) {
    let j = text.indexOf('\n', i);
    if (j === -1) j = text.length;
    const line = text.slice(i, j).trim();
    i = j + 1;
    if (line && line[0] === '{') {
      try { yield JSON.parse(line); } catch { /* skip a broken line */ }
    }
  }
}

// ---------- where each agent keeps its logs ----------

export function claudeCodeDirs() {
  const dirs = [];
  const env = process.env.CLAUDE_CONFIG_DIR;
  if (env) for (const d of env.split(',')) dirs.push(join(d.trim(), 'projects'));
  dirs.push(join(HOME, '.config', 'claude', 'projects'), join(HOME, '.claude', 'projects'));
  return [...new Set(dirs)].filter((d) => existsSync(d));
}

export function codexDirs() {
  const home = process.env.CODEX_HOME || join(HOME, '.codex');
  return [join(home, 'sessions'), join(home, 'archived_sessions')].filter((d) => existsSync(d));
}

export function geminiCliDirs() {
  const home = process.env.GEMINI_CLI_HOME || HOME;
  return [join(home, '.gemini', 'tmp')].filter((d) => existsSync(d));
}

// ---------- events ----------
// Every reader returns events: { t, session, project, model, in, out, cacheRead, cacheWrite, reasoning }

export function readClaudeCode(text, file) {
  const events = [];
  for (const r of lines(text)) {
    if (r.type !== 'assistant' || !r.message?.usage) continue;
    const u = r.message.usage;
    const t = Date.parse(r.timestamp);
    if (!Number.isFinite(t)) continue;
    events.push({
      t,
      key: r.message.id ? `${r.message.id}|${r.requestId || ''}` : null,
      // A sidechain can replay a parent response under a new request id; the message id still matches.
      msgKey: r.message.id ? `${r.sessionId || ''}|${r.message.id}` : null,
      sidechain: r.isSidechain === true,
      session: cleanName(r.sessionId || basename(file, '.jsonl'), 64),
      project: projectName(r.cwd),
      model: cleanName(r.message.model) || 'unknown',
      in: n(u.input_tokens),
      out: n(u.output_tokens),
      cacheRead: n(u.cache_read_input_tokens),
      cacheWrite: n(u.cache_creation_input_tokens),
      reasoning: 0,
    });
  }
  return events;
}

export function readCodex(text, file) {
  const events = [];
  let session = cleanName(basename(file).replace(/\.jsonl(\.zst)?$/, ''), 80);
  let project = null;
  let model = null;
  let prevTotal = null;
  let limits = null;
  for (const r of lines(text)) {
    const p = r.payload || {};
    if (r.type === 'session_meta') {
      session = cleanName(p.id, 64) || session;
      project = projectName(p.cwd) || project;
    } else if (r.type === 'turn_context') {
      model = cleanName(p.model) || model;
      project = projectName(p.cwd) || project;
    } else if (r.type === 'event_msg' && p.type === 'token_count') {
      const t = Date.parse(r.timestamp);
      if (p.rate_limits && Number.isFinite(t)) limits = { t, raw: p.rate_limits };
      const info = p.info;
      if (!info) continue;
      const total = info.total_token_usage;
      let last = info.last_token_usage;
      if (!last && total && prevTotal) {
        last = {
          input_tokens: n(total.input_tokens) - n(prevTotal.input_tokens),
          cached_input_tokens: n(total.cached_input_tokens) - n(prevTotal.cached_input_tokens),
          output_tokens: n(total.output_tokens) - n(prevTotal.output_tokens),
          reasoning_output_tokens: n(total.reasoning_output_tokens) - n(prevTotal.reasoning_output_tokens),
        };
      }
      // A repeated snapshot with the same cumulative total is not a new request.
      if (total && prevTotal && n(total.total_tokens) && n(total.total_tokens) === n(prevTotal.total_tokens)) { continue; }
      if (total) prevTotal = total;
      if (!last || !Number.isFinite(t)) continue;
      const cached = n(last.cached_input_tokens);
      events.push({
        t,
        key: `${session}|${t}|${n(last.input_tokens)}|${n(last.output_tokens)}`,
        session, project, model: model || 'unknown',
        // Codex counts cached tokens inside input; split them out so "in" is fresh input only.
        in: Math.max(0, n(last.input_tokens) - cached),
        out: n(last.output_tokens),
        cacheRead: cached,
        cacheWrite: 0,
        reasoning: n(last.reasoning_output_tokens),
      });
    }
  }
  return { events, limits };
}

function pickNum(obj, keys) {
  if (!obj || typeof obj !== 'object') return 0;
  for (const k of keys) if (Number.isFinite(+obj[k])) return n(obj[k]);
  return 0;
}

export function readGeminiCli(text, file) {
  const events = [];
  let doc;
  try { doc = JSON.parse(text); } catch {
    // Some versions write JSON lines.
    doc = { messages: [...lines(text)] };
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return events;
  const session = cleanName(doc.sessionId || doc.session_id || basename(file).replace(/\.jsonl?$/, ''), 64);
  const project = projectName(doc.projectRoot || doc.cwd || null);
  for (const m of Array.isArray(doc.messages) ? doc.messages : []) {
    const tok = m?.tokens || m?.stats?.tokens;
    if (!tok || typeof tok !== 'object') continue;
    const t = Date.parse(m.timestamp || m.created_at || doc.lastUpdated || doc.startTime);
    if (!Number.isFinite(t)) continue;
    const input = pickNum(tok, ['input', 'prompt', 'input_tokens', 'prompt_tokens']);
    const cached = pickNum(tok, ['cached', 'cached_tokens']);
    events.push({
      t,
      key: m.id ? `${session}|${m.id}` : `${session}|${t}|${input}`,
      session, project,
      model: cleanName(m.model || doc.model) || 'unknown',
      in: Math.max(0, input - cached),
      out: pickNum(tok, ['output', 'candidates', 'output_tokens', 'candidates_tokens']) + pickNum(tok, ['thoughts', 'thoughts_tokens', 'reasoning_tokens']),
      cacheRead: cached,
      cacheWrite: 0,
      reasoning: pickNum(tok, ['thoughts', 'thoughts_tokens', 'reasoning_tokens']),
    });
  }
  return events;
}

export const AGENTS = {
  'claude-code': {
    name: 'Claude Code',
    dirs: claudeCodeDirs,
    files: (dir) => walk(dir, (f) => f.endsWith('.jsonl')),
    read: (text, file) => ({ events: readClaudeCode(text, file), limits: null }),
  },
  codex: {
    name: 'Codex',
    dirs: codexDirs,
    files: (dir) => walk(dir, (f) => /\.jsonl(\.zst)?$/.test(f)),
    read: (text, file) => readCodex(text, file),
  },
  'gemini-cli': {
    name: 'Gemini CLI',
    dirs: geminiCliDirs,
    files: (dir) => walk(dir, (f) => /\.jsonl?$/.test(f) && f !== 'logs.json'),
    read: (text, file) => ({ events: readGeminiCli(text, file), limits: null }),
  },
};

export { readText };
