// Pace: are you using a limit faster or slower than its clock?
//
// used and elapsed are both shares from 0 to 100: how much of the limit is gone, and how much of
// its window has passed. Spending evenly keeps the two together.

import { tr, N_ } from './i18n.js';
const AHEAD_MARGIN = 5;    // points ahead of the clock before it counts as ahead
const BEHIND_MARGIN = 10;  // points behind the clock before it counts as behind
const EARLY = 3;           // too early in a window to judge

const PACE_EN = {
  ahead: { label: N_('Ahead of pace'), detail: N_('Using it faster than the clock. At this rate it runs out before it resets.') },
  ontrack: { label: N_('On track'), detail: N_('Using it at about the rate the window allows.') },
  behind: { label: N_('Behind pace'), detail: N_('Using it slower than the clock, so there is room to spare.') },
  done: { label: N_('Limit reached'), detail: N_('Nothing left until it resets.') },
  unknown: { label: N_('Too early to tell'), detail: N_('Not enough of the window has passed to judge.') },
};
// Read when shown, so the text follows the language chosen after this module loaded.
export const PACE_TEXT = Object.fromEntries(Object.entries(PACE_EN).map(([k, v]) => [k, { get label() { return tr(v.label); }, get detail() { return tr(v.detail); } }]));

export function paceStatus(used, elapsed) {
  if (!Number.isFinite(used)) return 'unknown';
  if (used >= 100) return 'done';
  if (!Number.isFinite(elapsed) || elapsed < EARLY) return used >= 50 ? 'ahead' : 'unknown';
  const diff = used - elapsed;
  if (diff >= AHEAD_MARGIN) return 'ahead';
  if (diff <= -BEHIND_MARGIN) return 'behind';
  return 'ontrack';
}

// Share of a local "active day" that has passed, for daily token budgets.
// startMin and endMin are minutes after midnight, e.g. 480 and 1440 for 08:00 to 24:00.
export function dayElapsed(now = new Date(), startMin = 480, endMin = 1440) {
  const m = now.getHours() * 60 + now.getMinutes();
  if (endMin <= startMin) return null;
  if (m <= startMin) return 0;
  if (m >= endMin) return 100;
  return ((m - startMin) / (endMin - startMin)) * 100;
}

// Share of the local week (Monday start) that has passed, using the same active hours each day.
export function weekElapsed(now = new Date(), startMin = 480, endMin = 1440) {
  const dayIndex = (now.getDay() + 6) % 7; // Monday = 0
  const today = dayElapsed(now, startMin, endMin);
  if (today === null) return null;
  return ((dayIndex + today / 100) / 7) * 100;
}

export function budgetPace(spent, budget, elapsed) {
  if (!budget || budget <= 0) return null;
  const used = (spent / budget) * 100;
  return { used, elapsed, status: paceStatus(used, elapsed) };
}
