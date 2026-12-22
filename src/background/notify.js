import * as db from './db.js';
import { inQuietHours } from '../lib/settings.js';

const DAY = 24 * 3600 * 1000;
// Some alerts are about names and numbers a site reports, so a misbehaving page could invent new
// ones without end. No more than this many are shown in an hour, and this many ids remembered.
const HOUR_MAX = 30;
const IDS_MAX = 3000;
function trim(fired) {
  for (const [k, v] of Object.entries(fired)) if (v < Date.now() - 14 * DAY) delete fired[k];
  const all = Object.entries(fired);
  return all.length > IDS_MAX ? Object.fromEntries(all.sort((a, b) => b[1] - a[1]).slice(0, IDS_MAX)) : fired;
}

// Show a notification once per id. Quiet hours hold it back without marking it shown.
export async function fire(settings, id, title, message) {
  if (inQuietHours(settings)) return false;
  const recent = (await db.get('fired:shown', [])).filter((t) => t > Date.now() - DAY / 24);
  if (recent.length >= HOUR_MAX) return false;
  let fresh = false;
  await db.update('fired', (f) => {
    const fired = f || {};
    if (fired[id]) return fired;
    fired[id] = Date.now();
    fresh = true;
    return trim(fired);
  }, {});
  if (!fresh) return false;
  await db.update('fired:shown', (l) => [...(l || []).filter((t) => t > Date.now() - DAY / 24), Date.now()].slice(-HOUR_MAX), []);
  chrome.notifications.create(`tp|${id}`.slice(0, 500), {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: String(title).slice(0, 120),
    message: String(message).slice(0, 300),
    priority: 1,
  });
  return true;
}

// Mark ids as already shown, without showing them.
export async function markFired(ids) {
  await db.update('fired', (f) => {
    const fired = f || {};
    for (const id of ids) fired[id] ??= Date.now();
    return trim(fired);
  }, {});
}
