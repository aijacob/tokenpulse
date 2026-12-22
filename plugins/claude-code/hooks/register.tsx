// TokenPulse for Claude Code: your limits, pace, context and tokens, above the prompt and in a pane.
//
// The bar and the usage panel read figures only: what Claude Code already reports about limits, context
// and cost, and how many tokens each turn used. The conversation is read in one place, conversation(),
// and only when you press a button that copies it. It goes to your clipboard and nowhere else.
// There are no network requests, no files and no other programs.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Context, Limit, Notice, Reading, ReplyCost, Tokens, View } from '../types'
import {
  NONE, PACE_TEXT, addTurn, barPace, brief, count, current, dayKey, duration, elapsed, limitName, paceOf, passed, percent,
  points, readLimits, repliesLeft, replyCost, shortBy, summary, tokensLine,
} from './figures'
import { NOTE_REQUEST, SITES, TASKS, filesChanged, handoff, lastReply, markdown, spoken } from './handoff'
import type { Said } from './handoff'
import { peak } from './peak'
import type { Pace } from './figures'

const PANE = 'tokenpulse'
const TITLE = 'TokenPulse'
const MIN = 60_000
const CONTEXT_FULL = 80

const reading = atom({ plugin: 'tokenpulse', key: 'reading' } as const, null as Reading | null, { shape: 'reading-1' })
const context = atom({ plugin: 'tokenpulse', key: 'context' } as const, null as Context | null, { shape: 'context-1' })
const cost = atom({ plugin: 'tokenpulse', key: 'cost' } as const, null as number | null, { shape: 'cost-1' })
const cacheUntil = atom({ plugin: 'tokenpulse', key: 'cacheUntil' } as const, null as number | null, { shape: 'cache-1' })
const session = atom({ plugin: 'tokenpulse', key: 'session' } as const, NONE, { shape: 'tokens-1' })
const today = atom({ plugin: 'tokenpulse', key: 'today' } as const, NONE, { shape: 'tokens-1' })
const now = atom({ plugin: 'tokenpulse', key: 'now' } as const, 0, { shape: 'now-1' })
const isBarOn = atom({ plugin: 'tokenpulse', key: 'isBarOn' } as const, true, { shape: 'bar-1' })

const replies = atom({ plugin: 'tokenpulse', key: 'replies' } as const, [] as ReplyCost[], { shape: 'replies-1' })
const view = atom({ plugin: 'tokenpulse', key: 'view' } as const, 'usage' as View, { shape: 'view-1' })
const task = atom({ plugin: 'tokenpulse', key: 'task' } as const, 'continue', { shape: 'task-1' })
const ownTask = atom({ plugin: 'tokenpulse', key: 'ownTask' } as const, '', { shape: 'own-1' })
const notice = atom({ plugin: 'tokenpulse', key: 'notice' } as const, null as Notice | null, { shape: 'notice-1' })

type Usage = Awaited<ReturnType<EngineInterface['session']['usage']>>
type Measured = Pick<Usage, 'context' | 'rateLimits' | 'cost' | 'promptCache'>

/** Keeps what was just measured for the drawings, and the limits for the next session's start. */
async function keep($: EngineInterface, m: Measured): Promise<Limit[]> {
  const at = await $.clock.now()
  await update($, now, () => at)
  const { tokens, window, percent: full } = m.context
  if (tokens !== undefined && window > 0) {
    await update($, context, () => ({ tokens, window, percent: full ?? Math.round((tokens / window) * 100) }))
  }
  if (m.cost) await update($, cost, () => m.cost!.usd)
  await update($, cacheUntil, () => (m.promptCache?.isWarm ? (m.promptCache.expiresAt ?? null) : null))
  const limits = readLimits(m.rateLimits)
  if (limits.length) {
    await update($, reading, () => ({ limits, at, isLive: true }))
    await $.store.set('limits', { limits, at })
  }
  return limits
}

/** True once per id, across every open session, so each alert is shown one time. */
async function claim($: EngineInterface, id: string): Promise<boolean> {
  return (await $.store.set(id, await $.clock.now(), { ifVersion: 0 })).isSet
}

async function alertOn($: EngineInterface, limits: Limit[], at: number): Promise<void> {
  for (const limit of limits) {
    const step = passed(limit.used)
    if (step === null || limit.resetsAt === null || limit.resetsAt <= at) continue
    // The reset time can move by a few seconds between readings, so it is rounded to name the window.
    const id = `alert:${limit.kind}:${Math.round(limit.resetsAt / (10 * MIN))}:${step}`
    if (!(await claim($, id))) continue
    const left = duration(limit.resetsAt - at)
    $.ui.toast(
      step === 100
        ? `${limitName(limit.kind)} limit reached. It resets in ${left}.`
        : `${limitName(limit.kind)} limit is ${percent(limit.used)} used. It resets in ${left}.`,
      { timeoutMs: 10_000 },
    )
  }
}

/** Drops alert marks and daily totals that are no longer needed. */
async function tidy($: EngineInterface, at: number): Promise<void> {
  for (const key of await $.store.keys()) {
    if (key.startsWith('alert:')) {
      const marked = Number(await $.store.get(key))
      if (!(marked > at - 8 * 24 * 60 * MIN)) await $.store.delete(key)
    } else if (key.startsWith('day:') && key < dayKey(at - 30 * 24 * 60 * MIN)) await $.store.delete(key)
  }
}

/** Adds a turn to today's total, which every open session shares. */
async function addToday($: EngineInterface, next: (t: Tokens) => Tokens): Promise<void> {
  const key = dayKey(await $.clock.now())
  for (let i = 0; i < 5; i++) {
    const held = await $.store.get(key, { isVersioned: true })
    const total = next((held.value as Tokens | undefined) ?? NONE)
    if ((await $.store.set(key, total, { ifVersion: held.version })).isSet) {
      await update($, today, () => total)
      return
    }
  }
}

async function readToday($: EngineInterface): Promise<void> {
  const total = (await $.store.get(dayKey(await $.clock.now()))) as Tokens | undefined
  await update($, today, () => total ?? NONE)
}

const setBar = async ($: EngineInterface, on: boolean): Promise<void> => {
  await update($, isBarOn, () => on)
  await $.store.set('bar', on)
}

// ---------- hand-off and switching AI ----------

type Surface = NonNullable<Parameters<EngineInterface['ui']['copy']>[0]['surface']>
// Text an app would not copy, shown in the panel to copy by hand. In memory only, until the next button.
let byHand = ''

async function conversation($: EngineInterface): Promise<{ said: Said[]; files: string[] }> {
  const rows = await $.session.messages()
  return { said: spoken(rows), files: filesChanged(rows) }
}
const say = ($: EngineInterface, text: string, next: { href: string; name: string } | null = null, isShowingText = false) =>
  update($, notice, () => ({ text, href: next?.href ?? null, name: next?.name ?? null, isShowingText }))

/** Copies on the surface the press came from, and says what to do next. */
async function copyAnd($: EngineInterface, surface: Surface, text: string, done: string, next: { href: string; name: string } | null): Promise<void> {
  byHand = ''
  const copied = await $.ui.copy({ text, surface })
  if (copied.isCopied) return void (await say($, done, next))
  byHand = text
  await say($, 'This app did not confirm the copy. If pasting gives nothing, copy the text below.', next, true)
}
const dateOf = async ($: EngineInterface): Promise<string> => new Date(await $.clock.now()).toISOString().slice(0, 10)

async function moveTo($: EngineInterface, surface: Surface, site: (typeof SITES)[number]): Promise<void> {
  const id = await read($, task)
  const own = await read($, ownTask)
  if (id === 'custom' && !own.trim()) return void (await say($, 'Type your task first and press Enter, then pick an AI.'))
  const { said, files } = await conversation($)
  if (!said.length) return void (await say($, 'There are no messages to move yet.'))
  const made = handoff(said, files, id, own, await dateOf($))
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

const show = async ($: EngineInterface, which: View): Promise<void> => {
  await update($, view, () => which)
  await update($, notice, () => null)
  await $.ui.open({ id: PANE, title: TITLE })
}

const PACE_COLOR: Record<Pace, string> = { ahead: 'warning', ontrack: 'success', behind: 'success', done: 'error', unknown: 'inactive' }
const colorOf = (l: Limit, at: number): string => (l.used >= 90 ? 'error' : PACE_COLOR[paceOf(l, at)])
const fillOf = (full: number): string => (full >= 90 ? 'error' : full >= CONTEXT_FULL ? 'warning' : 'suggestion')

export const register: Register = (on, options) => {
  const alerts = options.alerts !== false
  let isContextTold = false
  // The limits as the running turn began, to see what its reply cost.
  let before: Limit[] | null = null
  let isAnswered = false

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tokenpulse',
      description: 'Show your limits, pace and tokens. Add "switch" to move this chat to another AI, or "bar" to turn the bar on or off',
    })
    const at = await $.clock.now()
    await update($, now, () => at)
    const kept = await $.store.get('bar')
    await update($, isBarOn, () => kept !== false)
    // Claude Code knows the limits only after its first reply, so start from the last ones seen.
    const last = (await $.store.get('limits')) as { limits: Limit[]; at: number } | undefined
    if (last && Array.isArray(last.limits)) await update($, reading, r => (r?.isLive ? r : { ...last, isLive: false }))
    await keep($, await $.session.usage())
    await readToday($)
    await tidy($, at)
    // Countdowns move by the minute.
    $.clock.every(MIN, async () => {
      const t = await $.clock.now()
      await update($, now, () => t)
      await readToday($)
    })

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    const limits = await keep($, e)
    if (before && isAnswered && limits.length) {
      const spent = replyCost(before, limits)
      before = null
      if (spent) await update($, replies, list => [...(list ?? []), spent].slice(-20))
    }
    if (alerts) {
      await alertOn($, limits, await $.clock.now())
      const full = e.context.percent ?? 0
      if (full < CONTEXT_FULL - 20) isContextTold = false
      else if (full >= CONTEXT_FULL && !isContextTold) {
        isContextTold = true
        $.ui.toast(`This conversation fills ${percent(full)} of the context. /compact shortens it, /clear starts fresh.`, { timeoutMs: 10_000 })
      }
    }

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const seen = await read($, reading)
      before = seen?.isLive ? seen.limits : null
      isAnswered = false
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const { usage } = e
    if (e.agentId === undefined) isAnswered = true
    if (usage) {
      const isMain = e.agentId === undefined
      await update($, session, t => addTurn(t ?? NONE, usage, isMain))
      await addToday($, t => addTurn(t, usage, isMain))
    }

    return next(e)
  })

  on('command.run', { command: 'tokenpulse' }, async ($, e) => {
    if (e.args.trim().toLowerCase() === 'bar') {
      const isOn = !(await read($, isBarOn))
      await setBar($, isOn)
      return { text: isOn ? 'TokenPulse bar is on.' : 'TokenPulse bar is off. Type /tokenpulse bar to bring it back.', isTextDisplayOnly: true }
    }
    if (/^(switch|handoff|hand-off|move)$/i.test(e.args.trim())) {
      await show($, 'switch')
      return { text: 'Pick a task and an AI in the TokenPulse panel.', isTextDisplayOnly: true }
    }
    const at = await $.clock.now()
    const limits = current(await read($, reading), at)
    await show($, 'usage')
    const text = summary(limits, await read($, context), at)

    return { text: text || 'Your limits show here after Claude’s first reply.', isTextDisplayOnly: true }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, isBarOn))) return next(e)
    const at = await read($, now)
    const seen = await read($, reading)
    const limits = current(seen, at)
    const full = await read($, context)
    if (!limits.length && !full) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    // What does not fit goes first: the reset times, then the small bars.
    // A terminal's cells are all one width; an app's text is narrower than the cells it reports.
    const room = e.props.bodyColumns * (e.surface === 'terminal' ? 1 : 1.5)
    const n = limits.length || 1
    const hasSwitch = room >= 28 * n + 34
    const hasPace = limits.length > 0 && room >= 32 * n + 44
    const hasResets = room >= 28 * n + 24
    const hasBars = room >= 22 * n + 24
    const pace = barPace(limits, at)

    return (
      <Box gap={2} alignItems="center" flexWrap="nowrap">
        {limits.map(l => (
          <Box gap={1} alignItems="center" flexShrink={0}>
            <Text dimColor>{limitName(l.kind)}</Text>
            {hasBars && meter(e.surface === 'terminal', Box, l.used, colorOf(l, at), 8)}
            <Text tabular weight="semibold" color={l.used >= 75 || paceOf(l, at) === 'ahead' ? colorOf(l, at) : undefined}>{percent(l.used)}</Text>
            {hasResets && l.resetsAt !== null && <Text dimColor tabular>{brief(l.resetsAt - at)}</Text>}
          </Box>
        ))}
        {full && (
          <Box gap={1} flexShrink={0}>
            <Text dimColor>Context</Text>
            <Text tabular weight="semibold" color={full.percent >= CONTEXT_FULL ? fillOf(full.percent) : undefined}>{percent(full.percent)}</Text>
          </Box>
        )}
        {hasPace && pace && <Text color={pace.isFast ? 'warning' : 'success'} wrap="truncate-end">{pace.text}</Text>}
        <Button key="details" plain dimColor label="Details" onPress={() => show($, 'usage')} />
        {hasSwitch && <Button key="switch" plain dimColor label="Switch AI" onPress={() => show($, 'switch')} />}
      </Box>
    )

    function meter(isTerminal: boolean, B: typeof Box, used: number, color: string, width: number) {
      const height = isTerminal ? 1 : 0.3
      const share = Math.round(Math.min(100, Math.max(0, used)))
      return (
        <B width={width} height={height} backgroundColor={isTerminal ? 'userMessageBackground' : 'promptBorder'}>
          {share > 0 && <B width={`${share}%`} height={height} backgroundColor={color} />}
        </B>
      )
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const which = await read($, view)
    const { Box, Button, Text } = $.ui.resolve(e)
    const tabs = (
      <Box gap={1}>
        <Button key="tab-usage" label="Usage" variant={which === 'usage' ? 'primary' : 'secondary'} onPress={() => show($, 'usage')} />
        <Button key="tab-switch" label="Switch AI" variant={which === 'switch' ? 'primary' : 'secondary'} onPress={() => show($, 'switch')} />
      </Box>
    )
    if (which === 'switch') return switching()

    const at = await read($, now)
    const seen = await read($, reading)
    const limits = current(seen, at)
    const full = await read($, context)
    const used = await read($, session)
    const day = await read($, today)
    const usd = await read($, cost)
    const warm = await read($, cacheUntil)
    const costs = await read($, replies)
    const last = costs.at(-1)
    const more = repliesLeft(costs, limits)
    const hours = peak(at)
    const isOn = await read($, isBarOn)
    const isTerminal = e.surface === 'terminal'
    // A chat in the cloud keeps nothing from other chats, so its total would only repeat this session.
    const isWider = day.sent + day.received > used.sent + used.received

    const bar = (share: number, color: string) => {
      const height = isTerminal ? 1 : 0.3
      const w = Math.round(Math.min(100, Math.max(0, share)))
      return (
        <Box width="100%" height={height} backgroundColor={isTerminal ? 'userMessageBackground' : 'promptBorder'}>
          {w > 0 && <Box width={`${w}%`} height={height} backgroundColor={color} />}
        </Box>
      )
    }
    const row = (name: string, value: string) => (
      <Box justifyContent="space-between" gap={2}>
        <Text dimColor>{name}</Text>
        <Text tabular>{value}</Text>
      </Box>
    )

    return (
      <Box flexDirection="column" gap={1}>
        {tabs}
        {!limits.length && <Text dimColor>Your limits show here after Claude’s first reply, on a Claude subscription.</Text>}
        {limits.map(l => {
          const gone = elapsed(l, at)
          const short = shortBy(l, at)
          return (
            <Box flexDirection="column">
              <Box justifyContent="space-between" gap={2}>
                <Text weight="semibold">{`${limitName(l.kind)} limit`}</Text>
                <Text tabular weight="semibold">{percent(l.used)}</Text>
              </Box>
              {bar(l.used, colorOf(l, at))}
              {gone !== null && <Text color={colorOf(l, at)}>{PACE_TEXT[paceOf(l, at)]}</Text>}
              {short !== null && <Text dimColor>{`At this rate it runs out about ${duration(short)} before it resets.`}</Text>}
              {l.resetsAt !== null && <Text dimColor tabular>{`Resets in ${duration(l.resetsAt - at)}${gone === null ? '' : `. ${percent(gone)} of the time has passed`}`}</Text>}
            </Box>
          )
        })}
        {seen && !seen.isLive && limits.length > 0 && <Text dimColor>{`Last seen ${duration(at - seen.at)} ago. Updates after Claude’s next reply.`}</Text>}
        {last && (
          <Box flexDirection="column">
            <Text weight="semibold">Last reply</Text>
            {row('5-hour limit', points(last.session))}
            {last.weekly !== null && row('Weekly limit', points(last.weekly))}
            {more && row('Replies left at this rate', `about ${more.n}`)}
          </Box>
        )}
        {full && (
          <Box flexDirection="column">
            <Box justifyContent="space-between" gap={2}>
              <Text weight="semibold">Context</Text>
              <Text tabular weight="semibold">{percent(full.percent)}</Text>
            </Box>
            {bar(full.percent, fillOf(full.percent))}
            <Text dimColor tabular>{`${count(full.tokens)} of ${count(full.window)} tokens, read again with every message`}</Text>
            {warm !== null && warm > at && <Text dimColor tabular>{`Cached for another ${duration(warm - at)}, so re-reading it costs less until then`}</Text>}
          </Box>
        )}
        <Box flexDirection="column">
          <Text weight="semibold">Tokens in this session</Text>
          {row('Sent', count(used.sent))}
          {row('Re-read from cache', count(used.cached))}
          {row('Received', count(used.received))}
          {usd !== null && row('At API prices, estimated', `$${usd.toFixed(2)}`)}
        </Box>
        {isWider && (
          <Box flexDirection="column">
            <Text weight="semibold">Today, all sessions</Text>
            <Text dimColor tabular>{tokensLine(day)}</Text>
          </Box>
        )}
        {hours && (
          <Box flexDirection="column">
            <Text weight="semibold" color={hours.isOn ? 'warning' : undefined}>{hours.isOn ? `Peak hours, for another ${duration(hours.changesIn)}` : `Peak hours start in ${duration(hours.changesIn)}`}</Text>
            <Text dimColor>In Claude chats on Free, Pro and Max the 5-hour limit runs out faster then. Claude Code on Pro and Max is exempt.</Text>
          </Box>
        )}
        <Box gap={1}>
          <Button key="bar" label={isOn ? 'Hide the bar' : 'Show the bar'} onPress={() => setBar($, !isOn)} />
        </Box>
      </Box>
    )

    async function switching() {
      const chosen = await read($, task)
      const own = await read($, ownTask)
      const said = await read($, notice)
      const { Link } = $.ui.resolve(e)
      // Phones draw no dropdown or text field, so there the tasks are buttons.
      const fields = e.surface === 'mobile' ? null : $.ui.resolve(e)
      return (
        <Box flexDirection="column" gap={1}>
          {tabs}
          {said && (
            <Box flexDirection="column" gap={0}>
              <Text color="success">{said.text}</Text>
              {said.href !== null && <Link href={said.href}>{`Open ${said.name}`}</Link>}
              {said.isShowingText && byHand !== '' && <Text mono>{byHand}</Text>}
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
  })
}
