// Runs in the page's own JavaScript world on claude.ai, grok.com and chatgpt.com only.
//
// It does three narrow things and nothing else:
//   claude.ai    notices when a reply starts and when its response stream ends
//   grok.com     copies the query allowance grok.com fetches for itself (/rest/rate-limits)
//   chatgpt.com  copies the limit fields of ChatGPT's own conversation/init response, and
//                Codex's plan limits from /backend-api/wham/usage when you open Codex there
//
// It never reads prompts or replies, never touches cookies or sign-in tokens, and makes no
// requests of its own. Everything it posts is checked again by the content script, because
// anything in this world can be seen and imitated by the page.

(() => {
  const GUARD = Symbol.for('tokenpulse.hook');
  if (window[GUARD]) return;
  Object.defineProperty(window, GUARD, { value: true });

  const host = location.hostname;
  const post = (type, payload) => {
    try { window.postMessage({ __tokenpulse: 1, type, ...payload }, location.origin); } catch { /* never break the page */ }
  };
  const urlOf = (input) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url || '');
  const methodOf = (input, init) => String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const pathOf = (url) => { try { return new URL(url, location.href).pathname; } catch { return ''; } };

  const CLAUDE_SEND = /\/api\/organizations\/[^/]+\/chat_conversations\/([0-9a-f-]{36})\/(?:retry_)?completion$/i;
  const CLAUDE_RPC = /PerformAction/i;
  const chatIdFromPath = () => (location.pathname.match(/\/chat\/([0-9a-f-]{36})/i) || [])[1] || null;

  function watchClaude(url, method, result) {
    if (method !== 'POST') return;
    const path = pathOf(url);
    const m = path.match(CLAUDE_SEND);
    if (!m && !CLAUDE_RPC.test(path)) return;
    const conversationId = m ? m[1] : chatIdFromPath();
    post('turn-start', { conversationId });
    result.then((res) => {
      if (!res.ok || !res.body) return post('turn-end', { conversationId });
      // Wait for the stream to end on a copy, without decoding it.
      const reader = res.clone().body.getReader();
      const started = Date.now();
      const pump = () => reader.read().then(({ done }) => {
        if (done || Date.now() - started > 20 * 60 * 1000) {
          if (!done) reader.cancel().catch(() => {});
          post('turn-end', { conversationId });
        } else pump();
      }, () => post('turn-end', { conversationId }));
      pump();
    }, () => post('turn-end', { conversationId }));
  }

  function bodyJson(init) {
    try { return typeof init?.body === 'string' ? JSON.parse(init.body) : null; } catch { return null; }
  }

  function watchGrok(url, method, init, result) {
    if (method !== 'POST' || pathOf(url) !== '/rest/rate-limits') return;
    const body = bodyJson(init);
    const model = typeof body?.modelName === 'string' ? body.modelName : null;
    const kind = typeof body?.requestKind === 'string' ? body.requestKind : null;
    if (!model) return;
    result.then((res) => (res.ok ? res.clone().json() : null)).then((data) => {
      if (data && typeof data === 'object') post('grok-limits', { model, kind, data });
    }).catch(() => {});
  }

  const CHATGPT_KEYS = ['blocked_features', 'model_limits', 'limits_progress'];
  function watchChatGPT(url, method, result) {
    // Codex on chatgpt.com reads its own plan limits from /backend-api/wham/usage.
    if (method === 'GET' && /\/backend-api\/wham\/usage$/.test(pathOf(url))) {
      result.then((res) => (res.ok ? res.clone().json() : null)).then((data) => {
        if (!data || typeof data !== 'object') return;
        const picked = { plan_type: data.plan_type, rate_limit: data.rate_limit, additional_rate_limits: Array.isArray(data.additional_rate_limits) ? data.additional_rate_limits.slice(0, 8) : [] };
        post('codex-usage', { data: picked });
      }).catch(() => {});
      return;
    }
    if (method !== 'POST' || !/\/backend-api\/conversation\/init$/.test(pathOf(url))) return;
    result.then((res) => (res.ok ? res.clone().json() : null)).then((data) => {
      if (!data || typeof data !== 'object') return;
      const picked = {};
      for (const k of CHATGPT_KEYS) if (Array.isArray(data[k])) picked[k] = data[k].slice(0, 20);
      if (Object.keys(picked).length) post('chatgpt-init', { data: picked });
    }).catch(() => {});
  }

  const original = window.fetch;
  window.fetch = function tokenpulseFetch(input, init) {
    const result = original.apply(this, arguments);
    try {
      const url = urlOf(input);
      const method = methodOf(input, init);
      if (host === 'claude.ai') watchClaude(url, method, result);
      else if (host === 'grok.com') watchGrok(url, method, init, result);
      else if (host === 'chatgpt.com' || host === 'chat.openai.com') watchChatGPT(url, method, result);
    } catch { /* never break the page */ }
    return result;
  };
})();

// Every fetch on the page passes through the wrapper above, so when a site's own security policy
// blocks one of its own trackers (grok.com does this constantly), Chrome lists that block under
// TokenPulse on chrome://extensions. Naming this script keeps those page errors on the page,
// where they belong; DevTools still shows them coming from "tokenpulse-page-hook.js".
//# sourceURL=tokenpulse-page-hook.js
