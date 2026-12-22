// Quotas other AI sites report about themselves.
//
// Grok answers how many queries are left per model at grok.com/rest/rate-limits. TokenPulse
// reads the answers grok.com fetches for itself, and asks again for the models you used recently.
//
// ChatGPT has no remaining-count endpoint. When you are close to or at a limit, its own
// conversation/init response names the blocked feature or model and when it resets. TokenPulse
// reads that response as the page receives it. It never touches ChatGPT's sign-in token.

import * as db from './db.js';
import { viaTab } from './net.js';
import { fire, markFired } from './notify.js';

const n = (v) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : null);
const clean = (v, max = 60) => (typeof v === 'string' ? v.replace(/[^\w .:+-]/g, '').slice(0, max) : null);

export { grokModelName } from '../lib/grok-models.js';
import { grokModelName } from '../lib/grok-models.js';
import { tr, N_, locale } from '../lib/i18n.js';

function parseGrokEntry(o, now) {
  if (!o || typeof o !== 'object') return null;
  const remaining = n(o.remainingQueries ?? o.remaining);
  const total = n(o.totalQueries ?? o.total);
  if (remaining === null) return null;
  const wait = n(o.waitTimeSeconds ?? o.resetAfterSeconds ?? o.secondsUntilReset);
  const win = n(o.windowSizeSeconds);
  return {
    remaining, total,
    resetsAt: wait && wait > 0 ? now + wait * 1000 : null,
    windowMs: win ? win * 1000 : null,
    tokensLeft: n(o.remainingTokens), tokensTotal: n(o.totalTokens),
  };
}

export function parseGrok(data, now = Date.now()) {
  const out = [];
  const main = parseGrokEntry(data, now);
  if (main) out.push({ effort: null, ...main });
  const hi = parseGrokEntry(data?.highEffortRateLimits, now);
  if (hi) out.push({ effort: 'high', ...hi });
  const lo = parseGrokEntry(data?.lowEffortRateLimits, now);
  if (lo) out.push({ effort: 'low', ...lo });
  return out;
}

// The page can name any model it likes, so only the most recently used ones are kept.
const MODELS_MAX = 30;
function trimModels(s) {
  const all = Object.entries(s.models);
  if (all.length > MODELS_MAX) s.models = Object.fromEntries(all.sort((a, b) => (b[1].lastUsed || b[1].at || 0) - (a[1].lastUsed || a[1].at || 0)).slice(0, MODELS_MAX));
  return s;
}

export async function recordGrok(model, kind, data, settings) {
  const entries = parseGrok(data);
  if (!entries.length) return;
  const now = Date.now();
  const store = await db.update('grok:limits', (cur) => {
    const s = cur || { models: {} };
    s.models[model] = { model, kind: kind || 'DEFAULT', entries, at: now, lastUsed: s.models[model]?.lastUsed || now };
    return trimModels(s);
  }, { models: {} });
  for (const e of entries) {
    if (!e.total) continue;
    const used = (1 - e.remaining / e.total) * 100;
    const crossed = [...settings.notify.thresholds].reverse().find((t) => used >= t);
    if (crossed) {
      const ids = settings.notify.thresholds.filter((t) => t <= crossed).map((t) => `grok|${model}|${e.effort}|${e.resetsAt ? Math.round(e.resetsAt / 600000) : 'x'}|${t}`);
      await fire(settings, ids[ids.length - 1], tr('$1: $2 of $3 queries left', grokModelName(model), e.remaining, e.total),
        e.resetsAt ? tr('Resets $1.', new Date(e.resetsAt).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })) : tr('Open TokenPulse for details.'));
      await markFired(ids);
    }
  }
  return store;
}

export async function noteGrokModel(model) {
  await db.update('grok:limits', (cur) => {
    const s = cur || { models: {} };
    s.models[model] = { ...(s.models[model] || { model, kind: 'DEFAULT', entries: [] }), lastUsed: Date.now() };
    return trimModels(s);
  }, { models: {} });
}

export async function refreshGrok(settings) {
  const s = await db.get('grok:limits', { models: {} });
  const recent = Object.values(s.models)
    .filter((m) => Date.now() - (m.lastUsed || m.at || 0) < 7 * 24 * 3600 * 1000)
    .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0))
    .slice(0, 4);
  for (const m of recent) {
    const res = await viaTab('grok', [{ method: 'POST', path: '/rest/rate-limits', body: { requestKind: m.kind || 'DEFAULT', modelName: m.model } }]);
    const json = res?.['/rest/rate-limits']?.json;
    if (json) await recordGrok(m.model, m.kind, json, settings);
  }
}

// ---------- ChatGPT ----------

function time(v, now) {
  if (v == null) return null;
  if (typeof v === 'number') return v < 1e12 ? (v > 1e9 ? v * 1000 : now + v * 1000) : v;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

// ChatGPT's feature names, as its conversation/init response lists them (December 2026), in the
// words its own interface uses. Unknown names are shown as they come, with spaces.
const FEATURES = {
  reason: N_('Thinking'), image_gen: N_('Images'), file_upload: N_('File uploads'), paste_text_to_file: N_('Long pastes'),
  deep_research: N_('Deep research'), agent: N_('Agent'), canvas: N_('Canvas'), voice: N_('Voice'), video_gen: N_('Videos'),
};
export const featureName = (name) => (Object.hasOwn(FEATURES, name) && FEATURES[name]) || name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function parseChatGPT(data, now = Date.now()) {
  const out = [];
  for (const b of Array.isArray(data?.blocked_features) ? data.blocked_features.slice(0, 20) : []) {
    const name = clean(b?.name || b?.feature_name || b?.feature);
    if (name) out.push({ key: name, label: featureName(name), state: 'blocked', limit: n(b.limit), resetsAt: time(b.resets_after ?? b.reset_after, now) });
  }
  for (const m of Array.isArray(data?.model_limits) ? data.model_limits.slice(0, 20) : []) {
    const name = clean(m?.model_slug || m?.slug || m?.model);
    if (name) out.push({ key: name, label: name, state: 'blocked', limit: n(m.limit), resetsAt: time(m.resets_after ?? m.reset_after, now) });
  }
  for (const p of Array.isArray(data?.limits_progress) ? data.limits_progress.slice(0, 20) : []) {
    const name = clean(p?.feature_name || p?.name);
    if (name) out.push({ key: name, label: featureName(name), state: 'progress', remaining: n(p.remaining), resetsAt: time(p.reset_after ?? p.resets_after, now) });
  }
  return out;
}

export async function recordChatGPT(data, settings) {
  const items = parseChatGPT(data);
  await db.set({ 'chatgpt:limits': { items, at: Date.now() } });
  for (const it of items.filter((i) => i.state === 'blocked')) {
    await fire(settings, `chatgpt|${it.label}|${it.resetsAt ? Math.round(it.resetsAt / 600000) : 'x'}`,
      tr('ChatGPT limit reached: $1', it.label),
      it.resetsAt ? tr('Available again $1.', new Date(it.resetsAt).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : tr('ChatGPT did not say when it resets.'));
  }
}
