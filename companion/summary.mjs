// Builds the usage summary TokenPulse asks for, with a small cache so unchanged log files
// are not parsed again. The cache holds the same numbers the summary does, nothing more.

import { statSync, readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { AGENTS, readText, hourKey } from './readers.mjs';

const DAY = 24 * 3600 * 1000;
const CACHE_VERSION = 3;

export function dataDir() {
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'TokenPulse');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'TokenPulse');
  return join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'tokenpulse');
}

function loadCache() {
  try {
    const c = JSON.parse(readFileSync(join(dataDir(), 'cache.json'), 'utf8'));
    if (c?.v === CACHE_VERSION && c.files) return c;
  } catch { /* first run or unreadable: start fresh */ }
  return { v: CACHE_VERSION, files: {} };
}

function saveCache(cache) {
  try {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, `cache.${process.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify(cache), { mode: 0o600 });
    renameSync(tmp, join(dir, 'cache.json'));
  } catch { /* a cache is optional */ }
}

const shortKey = (k) => (k ? createHash('sha1').update(k).digest('base64').slice(0, 12) : null);

// Compact event: [t, key, session, project, model, in, out, cacheRead, cacheWrite, reasoning, sidechain, msgKey]
const pack = (e) => [e.t, shortKey(e.key), e.session, e.project, e.model, e.in, e.out, e.cacheRead, e.cacheWrite, e.reasoning, e.sidechain ? 1 : 0, shortKey(e.msgKey)];

function scanAgent(id, cache, since) {
  const agent = AGENTS[id];
  const dirs = agent.dirs();
  const out = { events: [], limits: null, files: 0, dirs: dirs.length, lastActivity: 0 };
  const seenRollouts = new Set();
  for (const dir of dirs) {
    for (const file of agent.files(dir)) {
      let st;
      try { st = statSync(file); } catch { continue; }
      out.lastActivity = Math.max(out.lastActivity, st.mtimeMs);
      if (st.mtimeMs < since) continue; // nothing in this file is recent enough
      // Codex keeps an archived copy of some rollouts; the active copy wins.
      if (id === 'codex') {
        const name = basename(file).replace(/\.zst$/, '');
        if (seenRollouts.has(name)) continue;
        seenRollouts.add(name);
      }
      out.files += 1;
      const ck = `${id}|${file}`;
      let entry = cache.files[ck];
      if (!entry || entry.m !== st.mtimeMs || entry.s !== st.size) {
        let text = null;
        try { text = readText(file); } catch { text = null; }
        if (text === null) continue;
        const r = agent.read(text, file);
        text = null; // drop the file's text as soon as it is parsed
        entry = { m: st.mtimeMs, s: st.size, e: r.events.map(pack), l: r.limits || null };
        cache.files[ck] = entry;
      }
      entry.seen = true;
      for (const e of entry.e) if (e[0] >= since) out.events.push(e);
      if (entry.l && (!out.limits || entry.l.t > out.limits.t)) out.limits = entry.l;
    }
  }
  return out;
}

const add = (row, e) => { row[0] += e[5]; row[1] += e[6]; row[2] += e[7]; row[3] += e[8]; row[4] += 1; row[5] += e[9]; };
const empty = () => [0, 0, 0, 0, 0, 0]; // in, out, cacheRead, cacheWrite, messages, reasoning

function normaliseWindow(w, now) {
  if (!w || typeof w !== 'object') return null;
  const used = Number(w.used_percent ?? w.usedPercent);
  if (!Number.isFinite(used)) return null;
  const mins = Number(w.window_minutes ?? w.windowDurationMins ?? (w.limit_window_seconds ? w.limit_window_seconds / 60 : NaN));
  let resetsAt = Number(w.resets_at ?? w.resetsAt ?? w.reset_at);
  if (Number.isFinite(resetsAt)) resetsAt = resetsAt < 1e12 ? resetsAt * 1000 : resetsAt;
  else if (Number.isFinite(Number(w.resets_in_seconds ?? w.reset_after_seconds))) resetsAt = now + Number(w.resets_in_seconds ?? w.reset_after_seconds) * 1000;
  else resetsAt = null;
  return { usedPercent: Math.max(0, Math.min(100, used)), windowMinutes: Number.isFinite(mins) ? mins : null, resetsAt };
}

export function summarise({ days = 30, projectNames = true } = {}) {
  const now = Date.now();
  const since = now - Math.min(90, Math.max(1, days)) * DAY;
  const cache = loadCache();
  for (const v of Object.values(cache.files)) v.seen = false;
  const result = { version: 1, generatedAt: now, days, agents: {} };

  for (const id of Object.keys(AGENTS)) {
    const scan = scanAgent(id, cache, since);
    const keys = new Set();
    const msgKeys = new Set();
    // Keyed by names from the logs, so without inherited ones: a folder called __proto__ or
    // constructor must be an ordinary entry, not a way into every object in the program.
    const [hours, models, projects, sessions, modelDays] = Array.from({ length: 5 }, () => Object.create(null));
    let total = empty();
    // Sort so the earliest copy of a duplicated response wins, and main threads beat sidechains.
    scan.events.sort((a, b) => a[0] - b[0] || a[10] - b[10]);
    for (const e of scan.events) {
      if (e[1]) {
        if (keys.has(e[1])) continue;
        keys.add(e[1]);
      }
      if (e[11]) {
        if (e[10] && msgKeys.has(e[11])) continue; // sidechain replay of a response already counted
        msgKeys.add(e[11]);
      }
      add(total, e);
      add(hours[hourKey(e[0])] ||= empty(), e);
      add(models[e[4] || 'unknown'] ||= empty(), e);
      add(modelDays[`${hourKey(e[0]).slice(0, 10)}|${e[4] || 'unknown'}`] ||= empty(), e);
      const proj = projectNames ? (e[3] || 'Unknown project') : 'Hidden';
      add(projects[proj] ||= empty(), e);
      const s = sessions[e[2] || 'unknown'] ||= { id: e[2], project: projectNames ? e[3] : null, model: e[4], first: e[0], last: e[0], u: empty() };
      add(s.u, e);
      s.last = Math.max(s.last, e[0]);
      s.model = e[4] || s.model;
    }
    const topProjects = Object.entries(projects).sort((a, b) => (b[1][0] + b[1][1]) - (a[1][0] + a[1][1])).slice(0, 30);
    const topSessions = Object.values(sessions).sort((a, b) => b.last - a.last).slice(0, 40);
    let limits = null;
    if (scan.limits?.raw) {
      limits = {
        source: 'logs', at: scan.limits.t,
        primary: normaliseWindow(scan.limits.raw.primary, scan.limits.t),
        secondary: normaliseWindow(scan.limits.raw.secondary, scan.limits.t),
      };
    }
    result.agents[id] = {
      name: AGENTS[id].name,
      found: scan.dirs > 0,
      files: scan.files,
      lastActivity: scan.lastActivity || null,
      total,
      hours,
      models,
      modelDays,
      projects: Object.fromEntries(topProjects),
      sessions: topSessions,
      limits,
    };
  }

  // Forget files that no longer exist or fell out of every window.
  for (const [k, v] of Object.entries(cache.files)) if (!v.seen) delete cache.files[k];
  for (const v of Object.values(cache.files)) delete v.seen;
  saveCache(cache);
  return result;
}

// Cheap check of when each agent last wrote anything, from file times only.
export function activity() {
  const out = {};
  for (const [id, agent] of Object.entries(AGENTS)) {
    let last = 0;
    for (const dir of agent.dirs()) {
      for (const file of agent.files(dir)) {
        try { last = Math.max(last, statSync(file).mtimeMs); } catch { /* gone */ }
      }
    }
    out[id] = last || null;
  }
  return out;
}

export function detect() {
  const out = {};
  for (const [id, agent] of Object.entries(AGENTS)) out[id] = { name: agent.name, found: agent.dirs().length > 0 };
  return out;
}

export { normaliseWindow, existsSync };
