// Service status from the AI makers' public status pages, opt-in.
//
// Reads only the small public summary (no cookies, no sign-in) from two fixed addresses, and
// only after the person allowed TokenPulse to reach those pages.

import * as db from './db.js';
import { fire } from './notify.js';
import { tr, locale, N_ } from '../lib/i18n.js';

export const STATUS_PAGES = [
  { id: 'claude', name: 'Claude', origin: 'https://status.claude.com/*', url: 'https://status.claude.com/api/v2/status.json', page: 'https://status.claude.com/' },
  { id: 'openai', name: 'ChatGPT and Codex', origin: 'https://status.openai.com/*', url: 'https://status.openai.com/api/v2/status.json', page: 'https://status.openai.com/' },
];
const INDICATORS = ['none', 'minor', 'major', 'critical', 'maintenance'];
const MIN_GAP = 4 * 60 * 1000;

export async function allowed() {
  const { origins = [] } = await chrome.permissions.getAll();
  return STATUS_PAGES.every((p) => origins.includes(p.origin));
}

async function readOne(p) {
  try {
    const res = await fetch(p.url, { credentials: 'omit', redirect: 'error', cache: 'no-store' });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return { indicator: 'unknown', description: `HTTP ${res.status}` };
    const j = await res.json();
    const indicator = INDICATORS.includes(j?.status?.indicator) ? j.status.indicator : 'unknown';
    const description = typeof j?.status?.description === 'string' ? j.status.description.slice(0, 120) : '';
    return { indicator, description };
  } catch {
    return { indicator: 'unknown', description: N_('Could not reach the status page') };
  }
}

export async function refresh(settings, force = false) {
  if (!settings.status.on || !(await allowed())) return null;
  const prev = await db.get('status');
  if (!force && prev?.at && Date.now() - prev.at < MIN_GAP) return prev;
  const next = { at: Date.now(), pages: {} };
  for (const p of STATUS_PAGES) next.pages[p.id] = { ...(await readOne(p)), name: p.name, page: p.page };
  await db.set({ status: next });
  if (settings.notify.status) {
    for (const p of STATUS_PAGES) {
      const cur = next.pages[p.id];
      const was = prev?.pages?.[p.id]?.indicator;
      if (['minor', 'major', 'critical'].includes(cur.indicator) && was !== cur.indicator) {
        await fire(settings, `status|${p.id}|${cur.indicator}|${new Date().toDateString()}`, `${p.name}: ${cur.description || tr('service problem reported')}`,
          tr('Slow or failed replies may be on their side, not yours. Open the status page for details.'));
      }
    }
  }
  return next;
}
