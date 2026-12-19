// Every AI chat site TokenPulse can measure. Shared by the service worker and the pages.
//
// limits:  'real'     the site reports its own quota, TokenPulse shows it as is
//          'partial'  the site only reports a limit when you are close to it or have hit it
//          'none'     no quota is published, TokenPulse counts tokens only
// context: the conversation length the chat app works with on a typical paid plan, in tokens.
//          Plans and models differ, so the pill shows it as a rough share, never a hard limit.
// reading: 'steady'   message layout confirmed and stable for a long time
//          'beta'     best effort, the site changes its layout often

export const PROVIDERS = [
  {
    id: 'claude', context: 200000, name: 'Claude', maker: 'Anthropic',
    hosts: ['claude.ai'], matches: ['https://claude.ai/*'],
    limits: 'real', reading: 'steady',
    note: 'Real session and weekly limits from claude.ai. Includes Claude Duet, the mobile and desktop apps, and Claude Code, which share the same limits.',
  },
  {
    id: 'chatgpt', context: 128000, name: 'ChatGPT', maker: 'OpenAI',
    hosts: ['chatgpt.com', 'chat.openai.com'], matches: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
    limits: 'partial', reading: 'steady',
    note: 'Exact token counts, since ChatGPT uses the same tokenizer TokenPulse ships with. ChatGPT only reports a limit once you are close to it.',
  },
  {
    id: 'gemini', context: 1000000, name: 'Gemini', maker: 'Google',
    hosts: ['gemini.google.com'], matches: ['https://gemini.google.com/*'],
    limits: 'none', reading: 'steady',
    note: 'Token counts only. Google does not publish Gemini app quotas.',
  },
  {
    id: 'grok', context: 256000, name: 'Grok', maker: 'xAI',
    hosts: ['grok.com'], matches: ['https://grok.com/*'],
    limits: 'real', reading: 'beta',
    note: 'Real query allowance per model from grok.com, plus token counts.',
  },
  {
    id: 'perplexity', context: 128000, name: 'Perplexity', maker: 'Perplexity',
    hosts: ['www.perplexity.ai', 'perplexity.ai'], matches: ['https://www.perplexity.ai/*', 'https://perplexity.ai/*'],
    limits: 'none', reading: 'beta',
    note: 'Token counts only.',
  },
  {
    id: 'deepseek', context: 128000, name: 'DeepSeek', maker: 'DeepSeek',
    hosts: ['chat.deepseek.com'], matches: ['https://chat.deepseek.com/*'],
    limits: 'none', reading: 'beta',
    note: 'Token counts only.',
  },
  {
    id: 'mistral', context: 128000, name: 'Le Chat', maker: 'Mistral',
    hosts: ['chat.mistral.ai'], matches: ['https://chat.mistral.ai/*'],
    limits: 'none', reading: 'beta',
    note: 'Token counts only.',
  },
  {
    id: 'copilot', context: 128000, name: 'Copilot', maker: 'Microsoft',
    hosts: ['copilot.microsoft.com'], matches: ['https://copilot.microsoft.com/*'],
    limits: 'none', reading: 'beta',
    note: 'Token counts only.',
  },
];

export const PROVIDER_IDS = PROVIDERS.map((p) => p.id);
export const byId = (id) => PROVIDERS.find((p) => p.id === id) || null;

export function providerForUrl(url) {
  let host;
  try { host = new URL(url).hostname; } catch { return null; }
  return PROVIDERS.find((p) => p.hosts.includes(host)) || null;
}

export function originsFor(id) {
  return byId(id)?.matches || [];
}
