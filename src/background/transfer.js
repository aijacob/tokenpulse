// Moving a conversation to another AI. The text goes from the page it was read on straight into
// the message box of a new chat on the other site, held in memory for that one tab only and never
// stored. Reading a chat's page uses none of the account's usage, so this works after a limit is hit.

import { chatUrl, newChatUrl, cursorLink, providerForUrl } from '../lib/providers.js';
import * as db from './db.js';

// The Kimi address the person last used (kimi.ai or kimi.com), since each has its own sign-in.
const originFor = async (p) => (p === 'kimi' ? db.get('origin:kimi', null) : null);

const pending = new Map(); // tab id -> { to, text, at, from }
// Which chat each moved-to tab came from, so its reply can go back: tab id -> { at, provider, tabId, url, task },
// where `at` is the AI the tab was opened on
const links = new Map();
const KEEP_MS = 3 * 60 * 1000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

chrome.tabs.onRemoved.addListener((id) => { pending.delete(id); links.delete(id); });

// Opens a new chat on `to` and leaves the text for that tab's content script to pick up.
// `from` is the chat it came from ({ provider, tabId, url, task }), for the way back.
export async function openWith(to, text, from = null, url = null) {
  url ||= newChatUrl(to, await originFor(to));
  if (!url) return false;
  const tab = await chrome.tabs.create({ url, active: true });
  pending.set(tab.id, { to, text, at: Date.now(), from });
  return true;
}

// Cursor: its prompt link opens the app with the text filled in, unsent. Nothing waits in a tab,
// and there is no way back, since the reply is in the app rather than a web page.
export async function openCursor(text) {
  const url = cursorLink(text);
  if (!url) return false;
  await chrome.tabs.create({ url, active: true });
  return true;
}

// The text waiting for a tab, once, and where it came from. Only the tab TokenPulse opened for it
// can collect it, and only while it is on the AI the person picked: if the tab has moved to another
// site by then, that site gets neither the text nor the way back.
export function take(tabId, provider) {
  const p = pending.get(tabId);
  const link = links.get(tabId);
  if (p && Date.now() - p.at >= KEEP_MS) pending.delete(tabId);
  if (!p || p.to !== provider || !pending.has(tabId)) return { text: null, from: link?.at === provider ? publicFrom(link) : null };
  pending.delete(tabId);
  if (p.from) links.set(tabId, { ...p.from, at: p.to });
  return { text: p.text, from: p.from ? publicFrom(p.from) : null };
}
const samePage = (a, b) => { try { const x = new URL(a), y = new URL(b); return x.origin === y.origin && x.pathname === y.pathname; } catch { return false; } };
const publicFrom = (f) => ({ provider: f.provider, task: f.task || null });

// Sends a reply back to the chat a tab was opened from: into that tab's message box if it is
// still open on the same chat, otherwise into the chat opened again in a new tab.
export async function back(tabId, text, provider) {
  const from = links.get(tabId);
  if (!from || from.at !== provider) return false;
  if (from.tabId != null) {
    const tab = await chrome.tabs.get(from.tabId).catch(() => null);
    if (tab && samePage(tab.url, from.url)) {
      const ok = await chrome.tabs.sendMessage(tab.id, { type: 'tp:prefill', text }, { frameId: 0 }).then((r) => r === true, () => false);
      if (ok) {
        await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        return true;
      }
    }
  }
  return openWith(from.provider, text, null, from.url);
}

// Reads a chat TokenPulse has seen before: opens it in a background tab, asks the content script
// there for a hand-off once the messages stop loading, then closes the tab.
export async function readChat(provider, chatId, to = null) {
  const url = chatUrl(provider, chatId, await originFor(provider));
  if (!url) return null;
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    let last = null;
    for (let i = 0; i < 30; i++) {
      await wait(1000);
      const here = await chrome.tabs.get(tab.id).catch(() => null);
      if (!here) return null;
      if (providerForUrl(here.url)?.id !== provider) continue; // on a sign-in page, or moved elsewhere
      const r = await chrome.tabs.sendMessage(tab.id, { type: 'tp:transcript', to }, { frameId: 0 }).catch(() => null);
      if (r?.n > 0 && last?.n === r.n && last.text.length === r.text.length) return r;
      last = r;
    }
    return last?.n > 0 ? last : null;
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}
