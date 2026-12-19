import * as db from './db.js';
import { inQuietHours } from '../lib/settings.js';

const DAY = 24 * 3600 * 1000;

// Show a notification once per id. Quiet hours hold it back without marking it shown.
export async function fire(settings, id, title, message) {
  if (inQuietHours(settings)) return false;
  let fresh = false;
  await db.update('fired', (f) => {
    const fired = f || {};
    if (fired[id]) return fired;
    fired[id] = Date.now();
    fresh = true;
    for (const [k, v] of Object.entries(fired)) if (v < Date.now() - 14 * DAY) delete fired[k];
    return fired;
  }, {});
  if (!fresh) return false;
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
    return fired;
  }, {});
}
