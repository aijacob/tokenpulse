// Hand-off and switching AI. The conversation is read in one place, conversation(), and only when
// you press a button that copies it. It goes to your clipboard and nowhere else.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement } from 'claude-code'

import type { Notice } from '../types'
import { NOTE_REQUEST, filesChanged, handoff, lastReply, markdown, spoken } from './handoff'
import type { Said } from './handoff'
import { copyAnd, say, textByHand } from './state'
import type { PaneEvent, Surface } from './state'
import { SITES, TASKS, taskOf } from './tasks'
import type { Site } from './tasks'

const task = atom({ plugin: 'tokenpulse', key: 'task' } as const, 'continue', { shape: 'task-1' })
const ownTask = atom({ plugin: 'tokenpulse', key: 'ownTask' } as const, '', { shape: 'own-1' })
const notice = atom({ plugin: 'tokenpulse', key: 'notice' } as const, null as Notice | null, { shape: 'notice-1' })

async function conversation($: EngineInterface): Promise<{ said: Said[]; files: string[] }> {
  const rows = await $.session.messages()
  return { said: spoken(rows), files: filesChanged(rows) }
}
async function dateOf($: EngineInterface): Promise<string> {
  return new Date(await $.clock.now()).toISOString().slice(0, 10)
}

async function moveTo($: EngineInterface, surface: Surface, site: Site): Promise<void> {
  const id = await read($, task)
  const own = await read($, ownTask)
  if (id === 'custom' && !own.trim()) return void (await say($, 'Type your task first and press Enter, then pick an AI.'))
  const { said, files } = await conversation($)
  if (!said.length) return void (await say($, 'There are no messages to move yet.'))
  const made = handoff(said, files, taskOf(id), own, await dateOf($))
  const short = made.left ? ` ${made.left} older message${made.left === 1 ? ' was' : 's were'} left out to fit.` : ''
  await copyAnd($, surface, made.text, `Copied for ${site.name}.${short} Open it, paste into the message box, check it, then send.`, { href: site.url, name: site.name })
}
async function copyChat($: EngineInterface, surface: Surface): Promise<void> {
  const { said } = await conversation($)
  if (!said.length) return void (await say($, 'There are no messages to copy yet.'))
  await copyAnd($, surface, markdown(said, await dateOf($)), 'The whole chat is on your clipboard as Markdown.', null)
}
async function copyLast($: EngineInterface, surface: Surface): Promise<void> {
  const text = lastReply((await conversation($)).said)
  if (!text) return void (await say($, 'There is no reply from Claude to carry over yet.'))
  await copyAnd($, surface, text, 'Claude’s last reply is on your clipboard. Open a new chat and paste it.', { href: 'https://claude.ai/new', name: 'a new chat' })
}
async function askNote($: EngineInterface, surface: Surface): Promise<void> {
  if ((await $.prompt.read()).text.trim()) return void (await say($, 'Your message box has text in it. Clear it first.'))
  const filled = await $.prompt.fill({ text: NOTE_REQUEST })
  if (filled.isFilled) return void (await say($, 'Added to your message box. Send it, then press “Copy last reply”.'))
  await copyAnd($, surface, NOTE_REQUEST, 'The request is on your clipboard. Paste it into the message box and send it, then press “Copy last reply”.', null)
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
        <Text dimColor>Pick what it should do, then the AI. The chat is copied for you to paste there.</Text>
      </Box>
      {fields
        ? <fields.Select key="task" label="Task" value={chosen} options={TASKS.map(t => ({ value: t.id, label: t.label }))} onSelect={(value: string) => { void update($, task, () => value) }} />
        : <Box gap={1} flexWrap="wrap">{TASKS.filter(t => t.id !== 'custom').map(t => <Button key={`task-${t.id}`} label={t.label} variant={t.id === chosen ? 'primary' : 'secondary'} onPress={() => update($, task, () => t.id)} />)}</Box>}
      {fields && chosen === 'custom' && <fields.Input key="own" label="Your task" placeholder="What should the next AI do?" value={own} submitLabel="save" onInput={(value: string) => { void update($, ownTask, () => value.slice(0, 2000)) }} onSubmit={(value: string) => { void update($, ownTask, () => value.slice(0, 2000)) }} />}
      <Box gap={1} flexWrap="wrap">
        {SITES.map(site => <Button key={`to-${site.id}`} label={site.name} onPress={press => moveTo($, press.surface, site)} />)}
      </Box>
      <Box flexDirection="column" gap={0}>
        <Text weight="semibold">Take it with you</Text>
        <Text dimColor>For a fresh Claude chat when this one gets long: ask for a note, send it, then copy the reply.</Text>
      </Box>
      <Box gap={1} flexWrap="wrap">
        <Button key="note" label="Ask for a hand-off note" onPress={press => askNote($, press.surface)} />
        <Button key="last" label="Copy last reply" onPress={press => copyLast($, press.surface)} />
        <Button key="chat" label="Copy as Markdown" onPress={press => copyChat($, press.surface)} />
      </Box>
    </Box>
  )
}
