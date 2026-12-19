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
  // textContent for counting (no layout work); innerText keeps line breaks for exports.
  const text = (el, rich) => ((rich ? el?.innerText : el?.textContent) || '').slice(0, 400000);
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

  // The message box: where people type. Tried in order; the first visible match wins.
  const INPUTS = {
    claude: ['[data-testid="chat-input"]', 'fieldset div[contenteditable="true"]', 'div.ProseMirror[contenteditable="true"]'],
    chatgpt: ['#prompt-textarea', 'form div[contenteditable="true"]', 'form textarea'],
    gemini: ['rich-textarea .ql-editor', 'rich-textarea', 'div[contenteditable="true"][role="textbox"]'],
    grok: ['form textarea', 'form div[contenteditable="true"]'],
    perplexity: ['#ask-input', 'textarea[placeholder]', 'div[contenteditable="true"][role="textbox"]'],
    deepseek: ['#chat-input', 'textarea'],
    mistral: ['form div[contenteditable="true"]', 'form textarea'],
    copilot: ['#userInput', 'textarea'],
  };
  const FALLBACK_INPUTS = ['form div[contenteditable="true"]', 'form textarea', 'div[contenteditable="true"][role="textbox"]', 'textarea'];
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 120 && r.height > 8; };
  function composerInput(id) {
    for (const sel of [...(INPUTS[id] || []), ...FALLBACK_INPUTS]) {
      for (const el of document.querySelectorAll(sel)) if (visible(el)) return el;
    }
    return null;
  }

  // Links to single chats, which sit below the main menu in the left panel.
  const CHAT_LINKS = { claude: 'a[href^="/chat/"], a[href^="/scheduled-task/"]', chatgpt: 'a[href^="/c/"]' };
  // The left panel's main menu: links that every account has, so the usage section can sit after them.
  const NAV_LINKS = {
    claude: /^\/(recents|projects|cowork|artifacts|code|customize|plugins|duet|explore|library|chats)(\/|$|\?)/,
    chatgpt: /^\/(gpts|library|codex|images|sora|g\/)/,
  };
  function navAnchor(id) {
    const re = NAV_LINKS[id];
    if (!re) return null;
    const navs = [...document.querySelectorAll('nav, aside')].filter((n) => {
      const r = n.getBoundingClientRect();
      return r.left < 40 && r.width >= 180 && r.width <= 420 && r.height > innerHeight * 0.5;
    });
    for (const nav of navs) {
      const links = [...nav.querySelectorAll('a[href]')].filter((a) => re.test(a.getAttribute('href') || ''));
      if (!links.length) continue;
      // The main menu sits above the chat lists. Lists like Recents can hold a matching link too
      // (Claude's "View all" goes to /chats), so only links above the first chat count, and the
      // section goes after the block around the last of them: the largest block that holds no
      // links to single chats.
      const chats = CHAT_LINKS[id];
      const firstChat = nav.querySelector(chats);
      const above = firstChat ? links.filter((a) => a.compareDocumentPosition(firstChat) & Node.DOCUMENT_POSITION_FOLLOWING) : links;
      const last = above.length ? above.at(-1) : firstChat ? links[0] : links.at(-1);
      let best = last;
      while (best.parentElement && best.parentElement !== nav && !best.parentElement.querySelector(chats)) best = best.parentElement;
      return { nav, after: best };
    }
    return null;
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
      text: (node, rich) => text(node, rich),
    },
    chatgpt: {
      chatId: pathId(/\/c\/([A-Za-z0-9-]{8,})/),
      onChat: () => /\/c\//.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*ChatGPT\s*$/i),
      // ChatGPT's markup as of December 2026 first, then the older role attribute.
      messages: () => [
        ...all('[data-user-message-bubble="true"], [data-message-author-role="user"]', 'user'),
        ...all('[data-response-body], [data-message-author-role="assistant"]', 'assistant'),
      ],
      streaming: (node) => !!node.querySelector('.result-streaming') || !!document.querySelector('[data-testid="stop-button"], button[aria-label*="Stop" i]'),
      text: (node, rich) => text(firstMatch(node, ['.markdown', '.whitespace-pre-wrap']), rich),
    },
    gemini: {
      chatId: pathId(/\/app\/([A-Za-z0-9_-]{6,})/),
      onChat: () => /\/app\/./.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*Gemini\s*$/i),
      messages: () => [...all('user-query', 'user'), ...all('model-response', 'assistant')],
      streaming: () => !!document.querySelector('button[aria-label*="Stop" i]'),
      text: (node, rich) => text(node.tagName === 'MODEL-RESPONSE' ? firstMatch(node, ['message-content']) : firstMatch(node, ['.query-text', '.query-content']), rich),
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
      text: (node, rich) => text(node, rich),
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
      text: (node, rich) => text(node, rich),
    },
    deepseek: {
      chatId: pathId(/\/s\/([A-Za-z0-9-]{6,})/),
      onChat: () => /\/s\//.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*DeepSeek\s*$/i),
      messages: () => [...document.querySelectorAll('.ds-message')].map((node) => ({
        node, role: node.querySelector('.ds-markdown') ? 'assistant' : 'user',
      })),
      streaming: () => !!document.querySelector('[class*="stop"]'),
      text: (node, rich) => text(firstMatch(node, ['.ds-markdown']), rich),
    },
    mistral: {
      chatId: pathId(/\/chat\/([A-Za-z0-9-]{6,})/),
      onChat: () => /\/chat\/./.test(location.pathname),
      title: titleFrom(/\s*[-–|]\s*Le Chat.*$/i),
      messages: () => generic(),
      streaming: () => !!document.querySelector('button[aria-label*="Stop" i]'),
      text: (node, rich) => text(node, rich),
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
      text: (node, rich) => text(node, rich),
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
      composerInput: () => { try { return composerInput(id); } catch { return null; } },
      navAnchor: () => { try { return navAnchor(id); } catch { return null; } },
      messages: () => {
        let list = [];
        try { list = adapter.messages(); } catch { list = []; }
        if (!list.length) { try { list = generic(); } catch { list = []; } }
        return uniq(list).sort(byOrder);
      },
    },
  };
})();
