// The line at the top of the Switch AI view, and copying. The engine lists what a file reads and
// writes from the file itself, so each file names the state it uses.

import { atom, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { Notice } from '../types'

const notice = atom({ plugin: 'tokenpulse', key: 'notice' } as const, null as Notice | null, { shape: 'notice-1' })

export type Surface = NonNullable<Parameters<EngineInterface['ui']['copy']>[0]['surface']>
export type PaneEvent = Extract<RenderInput, { component: 'Pane' }>
export type Next = { href: string; name: string } | null

// Text an app would not copy, shown in the panel to copy by hand. In memory only, until the next button.
let byHand = ''
export const textByHand = (): string => byHand

export async function say($: EngineInterface, text: string, next: Next = null, isShowingText = false): Promise<void> {
  await update($, notice, () => ({ text, href: next?.href ?? null, name: next?.name ?? null, isShowingText }))
}

/** Copies on the surface the press came from, and says what to do next. */
export async function copyAnd($: EngineInterface, surface: Surface, text: string, done: string, next: Next): Promise<void> {
  byHand = ''
  const copied = await $.ui.copy({ text, surface })
  if (copied.isCopied) return void (await say($, done, next))
  byHand = text
  await say($, 'This app did not confirm the copy. If pasting gives nothing, copy the text below.', next, true)
}
