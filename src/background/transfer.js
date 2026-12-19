// Moving a conversation to another AI. The text goes from the page it was read on straight into
// the message box of a new chat on the other site, held in memory for that one tab only and never
// stored. Reading a chat's page uses none of the account's usage, so this works after a limit is hit.

import { chatUrl, newChatUrl } from '../lib/providers.js';

const pending = new Map(); // tab id -> { text, at }
const KEEP_MS = 3 * 60 * 1000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

chrome.tabs.onRemoved.addListener((id) => pending.delete(id));

// Opens a new chat on `to` and leaves the text for that tab's content script to pick up.
export async function openWith(to, text) {
  const url = newChatUrl(to);
  if (!url) return false;
  const tab = await chrome.tabs.create({ url, active: true });
  pending.set(tab.id, { text, at: Date.now() });
  return true;
}

// The text waiting for a tab, once. Only the tab TokenPulse opened for it can collect it.
export function take(tabId) {
  const p = pending.get(tabId);
  pending.delete(tabId);
  return p && Date.now() - p.at < KEEP_MS ? p.text : null;
}

// Reads a chat TokenPulse has seen before: opens it in a background tab, asks the content script
// there for a hand-off once the messages stop loading, then closes the tab.
export async function readChat(provider, chatId) {
  const url = chatUrl(provider, chatId);
  if (!url) return null;
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    let last = null;
    for (let i = 0; i < 30; i++) {
      await wait(1000);
      const r = await chrome.tabs.sendMessage(tab.id, { type: 'tp:transcript' }, { frameId: 0 }).catch(() => null);
      if (r?.n > 0 && last?.n === r.n && last.text.length === r.text.length) return r;
      last = r;
    }
    return last?.n > 0 ? last : null;
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}
