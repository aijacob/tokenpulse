// API list prices, in US dollars per million tokens, used to show what coding agent usage
// would cost if it were paid for through each maker's API. A subscription does not charge
// this; it is a way to see the value of a plan and compare models.
//
// Sources, checked 18 Dec 2026:
//   Anthropic  platform.claude.com/docs/en/about-claude/pricing (cache write = 5-minute write)
//   OpenAI     developers.openai.com/api/docs/pricing (standard tier, short context)
//   Google     ai.google.dev/gemini-api/docs/pricing (paid tier, prompts up to 200k)
// Prices change. People can add or override any model in settings.

export const PRICES_CHECKED = '18 Dec 2026';

// First match wins, so more specific patterns come first. [input, output, cacheRead, cacheWrite]
const TABLE = [
  [/fable-?5[-.]2|mythos-?5[-.]2/, [8, 40, 0.2, 10]],
  [/fable-?5[-.]1|mythos-?5[-.]1/, [10, 50, 0.25, 12.5]],
  [/fable|mythos/, [10, 50, 1, 12.5]],
  [/opus-?5[-.]5/, [4, 20, 0.2, 5]],
  [/opus-?(5|4[-.][5-9])/, [5, 25, 0.5, 6.25]],
  [/opus/, [15, 75, 1.5, 18.75]],
  [/sonnet-?5[-.]5/, [2, 10, 0.1, 2.5]],
  [/sonnet-?5/, [2, 10, 0.2, 2.5]],
  [/sonnet/, [3, 15, 0.3, 3.75]],
  [/haiku-?5[-.]5/, [0.1, 0.5, 0.01, 0.125]],
  [/haiku/, [1, 5, 0.1, 1.25]],
  [/astra/, [8, 40, 0.4, 8]],
  [/sol\b|-sol/, [2, 10, 0.1, 2]],
  [/terra/, [1, 5, 0.05, 1]],
  [/luna/, [0.1, 0.5, 0.01, 0.1]],
  [/gemini.*flash-lite/, [0.3, 2.5, 0.03, 0.3]],
  [/gemini.*flash/, [0.75, 3.75, 0.075, 0.75]],
  [/gemini.*argon/, [2, 10, 0.1, 2]],
  [/gemini.*pro/, [2, 12, 0.2, 2]],
];

// Find the price for a model name. Custom prices from settings come first.
// Returns { in, out, cacheRead, cacheWrite, custom } or null when the model is unknown.
export function priceFor(model, custom = []) {
  const name = String(model || '').toLowerCase();
  if (!name) return null;
  for (const c of custom) {
    if (c.match && name.includes(c.match.toLowerCase())) return { in: c.in, out: c.out, cacheRead: c.cacheRead, cacheWrite: c.cacheWrite, custom: true };
  }
  for (const [re, p] of TABLE) if (re.test(name)) return { in: p[0], out: p[1], cacheRead: p[2], cacheWrite: p[3], custom: false };
  return null;
}

// Dollars for one set of token counts. Null when the model has no price.
export function costOf(model, t, custom = []) {
  const p = priceFor(model, custom);
  if (!p) return null;
  return ((t.in || 0) * p.in + (t.out || 0) * p.out + (t.cacheRead || 0) * p.cacheRead + (t.cacheWrite || 0) * p.cacheWrite) / 1e6;
}

// Format a US dollar amount, or convert it at the rate set in settings ({ code, rate }).
export function dollars(n, currency) {
  if (n == null || !Number.isFinite(n)) return '–';
  const code = currency?.code && currency.code !== 'USD' ? currency.code : 'USD';
  const v = code === 'USD' ? n : n * (currency.rate || 1);
  const f = (x, digits) => new Intl.NumberFormat('en-US', { style: 'currency', currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(x);
  if (v === 0) return f(0, 0);
  if (v < 0.01) return `<${f(0.01, 2)}`;
  if (v < 100) return f(v, 2);
  return f(Math.round(v), 0);
}
