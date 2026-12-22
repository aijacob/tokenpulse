// Turns the conversation into a hand-off for a new chat or another AI. Run only when the person
// presses a button for it; nothing here is kept. The wording and limits follow the browser
// extension (src/content/content.js).

export type Said = { role: 'user' | 'assistant'; text: string }
export type Row = { role: 'user' | 'assistant'; text: string; toolUses?: readonly { tool: string; input: Record<string, unknown>; isError?: true }[] }

/** About 12,000 tokens: small enough for one message on every site. */
export const PASTE_LIMIT = 48_000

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

export const NOTE_REQUEST =
  'Write a hand-off note so I can continue this in a new chat. Include the goal, the decisions made so far, where things stand now, open questions, next steps, and any code, names or numbers I will need. Keep it short and self-contained.'

// What the app adds to messages for the model is not part of what either side said.
const ADDED = /<(system-reminder|task-notification|local-command-[a-z]+|command-(?:name|message|args))>[\s\S]*?<\/\1>/g
const clean = (text: string): string => {
  const t = text.replace(ADDED, '').trim()
  return /^\[SYSTEM NOTIFICATION/.test(t) ? '' : t
}

/** What the person and Claude said, with one side's messages in a row joined. */
export function spoken(rows: readonly Row[]): Said[] {
  const out: Said[] = []
  for (const { role, text } of rows) {
    const t = clean(text)
    if (!t) continue
    const last = out.at(-1)
    if (last?.role === role) last.text += `\n\n${t}`
    else out.push({ role, text: t })
  }
  return out
}

/** The files Claude wrote or edited, so the next chat knows where the work is. */
export function filesChanged(rows: readonly Row[]): string[] {
  const files = new Set<string>()
  for (const row of rows) for (const use of row.toolUses ?? []) {
    const path = use.input.file_path ?? use.input.notebook_path
    if (!use.isError && /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(use.tool) && typeof path === 'string') files.add(path)
  }
  return [...files].slice(-30)
}

export function handoff(said: readonly Said[], files: readonly string[], taskId: string, custom: string, date: string, limit = PASTE_LIMIT): { text: string; left: number } {
  const cut = (x: string, n: number) => (x.length > n ? `${x.slice(0, n)}\n[cut to fit]` : x)
  let parts = said.map(m => `**${m.role === 'user' ? 'Me' : 'Claude'}:**\n${m.text}`)
  let left = 0
  if (parts.length && parts.join('\n\n').length > limit) {
    // The first message usually holds the goal; after it, as many recent messages as fit.
    const first = cut(parts[0]!, Math.floor(limit / 3))
    const tail: string[] = []
    let size = first.length
    for (let i = parts.length - 1; i > 0; i--) {
      const room = limit - size - 200
      const piece = parts[i]!
      if (piece.length + 2 > room) {
        if (room < 2000 && tail.length) break
        tail.unshift(cut(piece, Math.max(0, room)))
        break
      }
      tail.unshift(piece)
      size += piece.length + 2
    }
    left = parts.length - 1 - tail.length
    parts = [first, ...(left ? [`_[${left} message${left === 1 ? '' : 's'} in the middle left out to fit]_`] : []), ...tail]
  }
  const task = TASKS.find(t => t.id === taskId) ?? TASKS[0]
  const ask = task.ask || custom.trim() || TASKS[0].ask
  const why = task.id === 'continue' ? 'so I can keep working on it' : 'for context'
  const short = left ? ' It was too long to paste whole, so this has my first message and the most recent ones.' : ''
  const work = files.length ? `\n\nFiles Claude changed:\n${files.map(f => `- ${f}`).join('\n')}` : ''
  return { text: `I'm bringing over a conversation from Claude ${why}.${short} ${ask}${work}\n\n--- Conversation from Claude, ${date} ---\n\n${parts.join('\n\n')}\n\n--- End of conversation ---\n`, left }
}

export const markdown = (said: readonly Said[], date: string): string =>
  [`# Claude chat, ${date}`, ...said.map(m => `## ${m.role === 'user' ? 'You' : 'Claude'}\n\n${m.text}`)].join('\n\n') + '\n'

export function lastReply(said: readonly Said[]): string | null {
  const last = said.findLast(m => m.role === 'assistant')
  return last ? `Continuing from an earlier chat. Here is where we left off:\n\n${last.text}\n` : null
}
