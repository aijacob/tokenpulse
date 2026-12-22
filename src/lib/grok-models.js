// Display names for grok.com's internal model ids.
const MODEL_NAMES = {
  'grok-3': 'Grok 3', 'grok-4': 'Grok 4', 'grok-4-heavy': 'Grok 4 Heavy', 'grok-4-auto': 'Grok Auto',
  'grok-4-mini-thinking-tahoe': 'Grok 4 Fast', 'grok-4-1-non-thinking-w-tool': 'Grok 4.1',
  'grok-4-1-thinking-1129': 'Grok 4.1 Thinking', 'grok-420': 'Grok 4.20', 'grok-420-computer-use-sa': 'Grok 4.3',
};
export const grokModelName = (m) => (Object.hasOwn(MODEL_NAMES, m) && MODEL_NAMES[m]) || String(m).replace(/^grok-/, 'Grok ').replace(/-/g, ' ');
