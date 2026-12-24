// What the next AI can be asked to do, and where the chat can go.

export const TASKS = [
  { id: 'continue', label: 'Continue the conversation', ask: 'Read it, reply with a short summary of where we left off and what comes next, then wait for my next message.' },
  { id: 'opinion', label: 'Get a second opinion', ask: "Answer my last question yourself, independently, then say where you agree or disagree with Claude's last reply and why." },
  { id: 'check', label: 'Check the last reply', ask: "Check Claude's last reply for mistakes: wrong facts or numbers, broken code, missing steps. List each problem with its fix, then give a corrected version if anything needs changing." },
  { id: 'improve', label: 'Improve the last reply', ask: "Rewrite Claude's last reply to be clearer, more accurate and more complete, keeping what is already good. Give me only the improved version." },
  { id: 'research', label: 'Research it on the web', ask: 'Search the web for current, sourced information on my last question and answer it with links to your sources.' },
  { id: 'custom', label: 'Your own task', ask: '' },
] as const

export const SITES = [
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/' },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app' },
  { id: 'grok', name: 'Grok', url: 'https://grok.com/' },
  { id: 'perplexity', name: 'Perplexity', url: 'https://www.perplexity.ai/' },
  { id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/' },
  { id: 'mistral', name: 'Le Chat', url: 'https://chat.mistral.ai/chat' },
  { id: 'copilot', name: 'Copilot', url: 'https://copilot.microsoft.com/' },
  { id: 'kimi', name: 'Kimi', url: 'https://www.kimi.ai/' },
  { id: 'claude', name: 'Claude (new chat)', url: 'https://claude.ai/new' },
] as const

export type Task = (typeof TASKS)[number]
export type Site = (typeof SITES)[number]

/** The task with this id, or the first one. */
export const taskOf = (id: string): Task => TASKS.find(t => t.id === id) ?? TASKS[0]
