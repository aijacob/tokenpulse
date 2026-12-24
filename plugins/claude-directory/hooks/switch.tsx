// Switching AI in the edition for Anthropic's plugin directory. It does not read the conversation:
// each button puts a request in your message box, Claude writes the hand-off as a normal reply, and
// you copy that reply yourself.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement } from 'claude-code'

import type { Notice } from '../types'
import { copyAnd, say, textByHand } from './state'
import type { PaneEvent, Surface } from './state'
import { SITES, TASKS, taskOf } from './tasks'
import type { Site } from './tasks'

const task = atom({ plugin: 'tokenpulse', key: 'task' } as const, 'continue', { shape: 'task-1' })
const ownTask = atom({ plugin: 'tokenpulse', key: 'ownTask' } as const, '', { shape: 'own-1' })
const notice = atom({ plugin: 'tokenpulse', key: 'notice' } as const, null as Notice | null, { shape: 'notice-1' })

/** What Claude is asked to write for the next AI. */
export function request(site: Site, taskId: string, own: string): string {
  const chosen = taskOf(taskId)
  const ask = chosen.ask || own.trim()
  const quote = ['opinion', 'check', 'improve', 'research'].includes(chosen.id) ? ' Quote my last question and your last reply in full.' : ''
  return `Write a hand-off note that I can paste into ${site.name}. Include the goal, the decisions made so far, where things stand now, open questions, next steps, the files you changed, and any code, names or numbers it will need.${quote} End the note with this request to the next AI: "${ask}" Reply with the note only, so I can copy your whole reply.`
}

async function moveTo($: EngineInterface, surface: Surface, site: Site): Promise<void> {
  const id = await read($, task)
  const own = await read($, ownTask)
  if (id === 'custom' && !own.trim()) return void (await say($, 'Type your task first and press Enter, then pick an AI.'))
  // Only to see that the box is empty, so a message you are writing is not replaced.
  if ((await $.prompt.read()).text.trim()) return void (await say($, 'Your message box has text in it. Clear it first.'))
  const text = request(site, id, own)
  const next = { href: site.url, name: site.name }
  const then = `then copy Claude’s reply, open ${site.name} and paste it there.`
  const filled = await $.prompt.fill({ text })
  if (filled.isFilled) return void (await say($, `Added to your message box. Send it, ${then}`, next))
  await copyAnd($, surface, text, `The request is on your clipboard. Paste it into the message box and send it, ${then}`, next)
}

/** The Switch AI view of the panel. */
export async function switching($: EngineInterface, e: PaneEvent, tabs: RenderElement) {
  const chosen = await read($, task)
  const own = await read($, ownTask)
  const said = await read($, notice)
  const { Box, Button, Link, Text } = $.ui.resolve(e)
  // Phones draw no dropdown or text field, so there the tasks are buttons.
  const fields = e.surface === 'mobile' ? null : $.ui.resolve(e)
  return (
    <Box flexDirection="column" gap={1}>
      {tabs}
      {said && (
        <Box flexDirection="column" gap={0}>
          <Text color="success">{said.text}</Text>
          {said.href !== null && <Link href={said.href}>{`Open ${said.name}`}</Link>}
          {said.isShowingText && textByHand() !== '' && <Text mono>{textByHand()}</Text>}
        </Box>
      )}
      <Box flexDirection="column" gap={0}>
        <Text weight="semibold">Take this chat to another AI</Text>
        <Text dimColor>Pick what it should do, then the AI. Claude writes a hand-off note for it, and you copy the reply.</Text>
      </Box>
      {fields
        ? <fields.Select key="task" label="Task" value={chosen} options={TASKS.map(t => ({ value: t.id, label: t.label }))} onSelect={(value: string) => { void update($, task, () => value) }} />
        : <Box gap={1} flexWrap="wrap">{TASKS.filter(t => t.id !== 'custom').map(t => <Button key={`task-${t.id}`} label={t.label} variant={t.id === chosen ? 'primary' : 'secondary'} onPress={() => update($, task, () => t.id)} />)}</Box>}
      {fields && chosen === 'custom' && <fields.Input key="own" label="Your task" placeholder="What should the next AI do?" value={own} submitLabel="save" onInput={(value: string) => { void update($, ownTask, () => value.slice(0, 2000)) }} onSubmit={(value: string) => { void update($, ownTask, () => value.slice(0, 2000)) }} />}
      <Box gap={1} flexWrap="wrap">
        {SITES.map(site => <Button key={`to-${site.id}`} label={site.name} onPress={press => moveTo($, press.surface, site)} />)}
      </Box>
      <Text dimColor>TokenPulse does not read your conversation.</Text>
    </Box>
  )
}
