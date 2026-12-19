// Every AI chat site TokenPulse can measure. Shared by the service worker and the pages.
//
// limits:  'real'     the site reports its own quota, TokenPulse shows it as is
//          'partial'  the site only reports a limit when you are close to it or have hit it
//          'none'     no quota is published, TokenPulse counts tokens only
// reading: 'steady'   message layout confirmed and stable for a long time
//          'beta'     best effort, the site changes its layout often
import { N_ } from './i18n.js';

export const PROVIDERS = [
  {
    id: 'claude', name: 'Claude', maker: 'Anthropic',
    hosts: ['claude.ai'], matches: ['https://claude.ai/*'],
    limits: 'real', reading: 'steady',
    note: N_('Real session and weekly limits from claude.ai. Includes Claude Duet, the mobile and desktop apps, and Claude Code, which share the same limits.'),
  },
  {
    id: 'chatgpt', name: 'ChatGPT', maker: 'OpenAI',
    hosts: ['chatgpt.com', 'chat.openai.com'], matches: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
    limits: 'partial', reading: 'steady',
    note: N_('Exact token counts, since ChatGPT uses the same tokenizer TokenPulse ships with. ChatGPT only reports a limit once you are close to it.'),
  },
  {
    id: 'gemini', name: 'Gemini', maker: 'Google',
    hosts: ['gemini.google.com'], matches: ['https://gemini.google.com/*'],
    limits: 'none', reading: 'steady',
    note: N_('Token counts only. Google does not publish Gemini app quotas.'),
  },
  {
    id: 'grok', name: 'Grok', maker: 'xAI',
    hosts: ['grok.com'], matches: ['https://grok.com/*'],
    limits: 'real', reading: 'beta',
    note: N_('Real query allowance per model from grok.com, plus token counts.'),
  },
  {
    id: 'perplexity', name: 'Perplexity', maker: 'Perplexity',
    hosts: ['www.perplexity.ai', 'perplexity.ai'], matches: ['https://www.perplexity.ai/*', 'https://perplexity.ai/*'],
    limits: 'none', reading: 'beta',
    note: N_('Token counts only.'),
  },
  {
    id: 'deepseek', name: 'DeepSeek', maker: 'DeepSeek',
    hosts: ['chat.deepseek.com'], matches: ['https://chat.deepseek.com/*'],
    limits: 'none', reading: 'beta',
    note: N_('Token counts only.'),
  },
  {
    id: 'mistral', name: 'Le Chat', maker: 'Mistral',
    hosts: ['chat.mistral.ai'], matches: ['https://chat.mistral.ai/*'],
    limits: 'none', reading: 'beta',
    note: N_('Token counts only.'),
  },
  {
    id: 'copilot', name: 'Copilot', maker: 'Microsoft',
    hosts: ['copilot.microsoft.com'], matches: ['https://copilot.microsoft.com/*'],
    limits: 'none', reading: 'beta',
    note: N_('Token counts only.'),
  },
  {
    id: 'kimi', name: 'Kimi', maker: 'Moonshot AI',
    hosts: ['www.kimi.com', 'kimi.com', 'www.kimi.ai', 'kimi.ai'],
    matches: ['https://www.kimi.com/*', 'https://kimi.com/*', 'https://www.kimi.ai/*', 'https://kimi.ai/*'],
    limits: 'none', reading: 'beta',
    note: N_('Token counts only, estimated, since Kimi does not publish its chat quotas or tokenizer.'),
  },
  {
    id: 'cursor', name: 'Cursor', maker: 'SpaceX (Grok Build)', chat: false,
    hosts: ['cursor.com', 'www.cursor.com'], matches: ['https://cursor.com/*', 'https://www.cursor.com/*'],
    limits: 'real', reading: 'beta',
    note: N_('Plan usage from your cursor.com dashboard while a cursor.com tab is open. Cursor, now called Grok Build, does not publish this, so it may change.'),
  },
];

export const PROVIDER_IDS = PROVIDERS.map((p) => p.id);
export const byId = (id) => PROVIDERS.find((p) => p.id === id) || null;

export function providerForUrl(url) {
  let host;
  try { host = new URL(url).hostname; } catch { return null; }
  return PROVIDERS.find((p) => p.hosts.includes(host)) || null;
}

// The address of one chat, from the id TokenPulse stores for it.
// Kimi runs the same app at kimi.ai and kimi.com with separate sign-ins, so its links use the
// address the person was last on (`origin`, remembered by the service worker).
const KIMI_ORIGINS = ['https://www.kimi.ai', 'https://kimi.ai', 'https://www.kimi.com', 'https://kimi.com'];
const kimiOrigin = (o) => (KIMI_ORIGINS.includes(o) ? o : 'https://www.kimi.ai');

export const chatUrl = (provider, chatId, origin = null) => {
  if (!chatId || !/^[A-Za-z0-9_-]{1,128}$/.test(chatId)) return null;
  switch (provider) {
    case 'claude': return `https://claude.ai/chat/${chatId}`;
    case 'chatgpt': return `https://chatgpt.com/c/${chatId}`;
    case 'gemini': return `https://gemini.google.com/app/${chatId}`;
    case 'grok': return `https://grok.com/c/${chatId}`;
    case 'perplexity': return `https://www.perplexity.ai/search/${chatId}`;
    case 'deepseek': return `https://chat.deepseek.com/a/chat/s/${chatId}`;
    case 'mistral': return `https://chat.mistral.ai/chat/${chatId}`;
    case 'copilot': return `https://copilot.microsoft.com/chats/${chatId}`;
    case 'kimi': return `${kimiOrigin(origin)}/chat/${chatId}`;
    default: return null;
  }
};

// Where a new, empty chat starts on each site.
const NEW_CHAT = {
  claude: 'https://claude.ai/new', chatgpt: 'https://chatgpt.com/', gemini: 'https://gemini.google.com/app',
  grok: 'https://grok.com/', perplexity: 'https://www.perplexity.ai/', deepseek: 'https://chat.deepseek.com/',
  mistral: 'https://chat.mistral.ai/chat', copilot: 'https://copilot.microsoft.com/',
};

// Cursor takes a prompt through a link that opens its app with the text filled in, unsent
// (cursor.com/docs: deeplinks, at most 10,000 characters once encoded).
export const CURSOR_PROMPT = 'https://cursor.com/link/prompt?text=';
export const cursorLink = (text) => {
  const url = CURSOR_PROMPT + encodeURIComponent(String(text || ''));
  return url.length <= 10000 ? url : null;
};
export const newChatUrl = (provider, origin = null) => (provider === 'kimi' ? `${kimiOrigin(origin)}/` : NEW_CHAT[provider] || null);

export function originsFor(id) {
  return byId(id)?.matches || [];
}
