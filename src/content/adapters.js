// How TokenPulse finds messages on each AI site. Runs in the content script's private world.
//
// Each adapter lists the elements that hold a user message or a reply. Sites change their markup,
// so every adapter has fallbacks, and TokenPulse reports in settings when a page shows a chat
// but no messages can be found, instead of quietly counting nothing.

(() => {
  if (globalThis.TP_ADAPTERS) return;

  const byOrder = (a, b) => (a.node === b.node ? 0 : a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  const uniq = (list) => {
    const seen = new Set();
    return list.filter((m) => {
      if (seen.has(m.node)) return false;
      // Drop a match nested inside another match of the same role.
      for (const other of list) if (other !== m && other.node.contains(m.node) && other.node !== m.node) return false;
      seen.add(m.node);
      return true;
    });
  };
  const all = (sel, role) => [...document.querySelectorAll(sel)].map((node) => ({ node, role }));
  const firstMatch = (node, sels) => {
    for (const s of sels) { const el = node.querySelector(s); if (el) return el; }
    return node;
  };
  const text = (el) => (el?.textContent || '').slice(0, 400000);
  const pathId = (re) => () => (location.pathname.match(re) || [])[1] || null;
  const titleFrom = (suffix) => () => {
    const t = document.title.replace(suffix, '').trim();
    return t && !/^(new chat|claude|chatgpt|gemini|grok|perplexity|deepseek|le chat|copilot)$/i.test(t) ? t.slice(0, 140) : null;
  };

  // Elements that carry a role in an attribute, used as the fallback on every site.
  function generic() {
    const out = [];
    for (const node of document.querySelectorAll('[data-message-author-role], [data-role], [data-author]')) {
      const r = (node.getAttribute('data-message-author-role') || node.getAttribute('data-role') || node.getAttribute('data-author') || '').toLowerCase();
      if (r === 'user' || r === 'human') out.push({ node, role: 'user' });
      else if (r === 'assistant' || r === 'ai' || r === 'bot' || r === 'model') out.push({ node, role: 'assistant' });
    }
    return out;
  }

  const A = {
    claude: {
      chatId: pathId(/\/chat\/([0-9a-f-]{36})/i),
      onChat: () => /\/chat\//.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*Claude\s*$/i),
      messages: () => [
        ...all('[data-testid="user-message"]', 'user'),
        ...all('.font-claude-response, .font-claude-message, [data-testid="assistant-message"]', 'assistant'),
      ],
      streaming: (node) => !!node.closest('[data-is-streaming="true"]'),
      text: (node) => text(node),
    },
    chatgpt: {
      chatId: pathId(/\/c\/([A-Za-z0-9-]{8,})/),
      onChat: () => /\/c\//.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*ChatGPT\s*$/i),
      messages: () => generic().filter((m) => m.node.hasAttribute('data-message-author-role')),
      streaming: (node) => !!node.querySelector('.result-streaming') || !!document.querySelector('[data-testid="stop-button"]'),
      text: (node) => text(firstMatch(node, ['.markdown', '.whitespace-pre-wrap'])),
    },
    gemini: {
      chatId: pathId(/\/app\/([A-Za-z0-9_-]{6,})/),
      onChat: () => /\/app\/./.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*Gemini\s*$/i),
      messages: () => [...all('user-query', 'user'), ...all('model-response', 'assistant')],
      streaming: () => !!document.querySelector('button[aria-label*="Stop" i]'),
      text: (node) => text(node.tagName === 'MODEL-RESPONSE' ? firstMatch(node, ['message-content']) : firstMatch(node, ['.query-text', '.query-content'])),
    },
    grok: {
      chatId: () => (location.pathname.match(/\/c\/([A-Za-z0-9_-]{6,})/) || [])[1] || new URLSearchParams(location.search).get('chat') || null,
      onChat: () => /\/c\//.test(location.pathname) || new URLSearchParams(location.search).has('chat'),
      title: titleFrom(/\s*[-–|]\s*Grok\s*$/i),
      messages: () => {
        const tagged = [...all('[data-testid="user-message"]', 'user'), ...all('[data-testid="assistant-message"]', 'assistant')];
        if (tagged.length) return tagged;
        return [...document.querySelectorAll('.message-bubble')].map((node) => ({
          node, role: node.closest('[class*="items-end"]') ? 'user' : 'assistant',
        }));
      },
      streaming: () => !!document.querySelector('button[aria-label*="Stop" i]'),
      text: (node) => text(node),
    },
    perplexity: {
      chatId: pathId(/\/search\/([A-Za-z0-9._-]{6,})/),
      onChat: () => /\/search\//.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*Perplexity\s*$/i),
      messages: () => [
        ...all('[data-testid="user-query"], h1[class*="query"], div[class*="group/query"] h1, div[class*="group/query"] span', 'user'),
        ...all('div[id^="markdown-content"], .prose', 'assistant'),
      ],
      streaming: () => !!document.querySelector('button[aria-label*="Stop" i]'),
      text: (node) => text(node),
    },
    deepseek: {
      chatId: pathId(/\/s\/([A-Za-z0-9-]{6,})/),
      onChat: () => /\/s\//.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*DeepSeek\s*$/i),
      messages: () => [...document.querySelectorAll('.ds-message')].map((node) => ({
        node, role: node.querySelector('.ds-markdown') ? 'assistant' : 'user',
      })),
      streaming: () => !!document.querySelector('[class*="stop"]'),
      text: (node) => text(firstMatch(node, ['.ds-markdown'])),
    },
    mistral: {
      chatId: pathId(/\/chat\/([A-Za-z0-9-]{6,})/),
      onChat: () => /\/chat\/./.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*Le Chat.*$/i),
      messages: () => generic(),
      streaming: () => !!document.querySelector('button[aria-label*="Stop" i]'),
      text: (node) => text(node),
    },
    copilot: {
      chatId: pathId(/\/chats\/([A-Za-z0-9_-]{6,})/),
      onChat: () => /\/chats\//.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*(Microsoft )?Copilot.*$/i),
      messages: () => {
        const tagged = [...all('[data-content="user-message"]', 'user'), ...all('[data-content="ai-message"]', 'assistant')];
        return tagged.length ? tagged : generic();
      },
      streaming: () => !!document.querySelector('button[aria-label*="Stop" i]'),
      text: (node) => text(node),
    },
  };

  const HOSTS = {
    'claude.ai': 'claude', 'chatgpt.com': 'chatgpt', 'chat.openai.com': 'chatgpt', 'gemini.google.com': 'gemini',
    'grok.com': 'grok', 'www.perplexity.ai': 'perplexity', 'perplexity.ai': 'perplexity', 'chat.deepseek.com': 'deepseek',
    'chat.mistral.ai': 'mistral', 'copilot.microsoft.com': 'copilot',
  };

  const id = HOSTS[location.hostname] || null;
  const adapter = id ? A[id] : null;
  globalThis.TP_ADAPTERS = {
    provider: id,
    adapter: adapter && {
      ...adapter,
      messages: () => {
        let list = [];
        try { list = adapter.messages(); } catch { list = []; }
        if (!list.length) { try { list = generic(); } catch { list = []; } }
        return uniq(list).sort(byOrder);
      },
    },
  };
})();
