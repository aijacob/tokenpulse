import { expect, mock, test } from 'claude-code/testing'

const HOUR = 3_600_000
const START = Date.UTC(2026, 11, 22, 8, 0)
const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const
const iso = (ms: number) => new Date(START + ms).toISOString()

const BAND = {
  plugin: 'tokenpulse', component: 'AbovePrompt', requestId: 'band',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 140, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const
const PANE = {
  plugin: 'tokenpulse', component: 'Pane', requestId: 'tokenpulse',
  props: { title: 'TokenPulse', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const measured = (five: number, week: number, full = 38) => ({
  context: { tokens: full * 2000, window: 200_000, percent: full },
  rateLimits: [
    { kind: 'five_hour', percentUsed: five, resetsAt: iso(2 * HOUR) },
    { kind: 'seven_day', percentUsed: week, resetsAt: iso(3 * 24 * HOUR) },
  ],
  cost: { usd: 1.234 },
})

// Stands for the engine beneath the plugin. Returns the toasts it was asked for.
function engine(on: any, usage: any = { startedAt: START, context: { window: 200_000 }, rateLimits: [] }, stored: Record<string, unknown> = {}) {
  const toasts: string[] = []
  mock.clock(on, { now: START })
  mock.store(on, stored)
  on('command.register', () => ({ value: { command: 'tokenpulse' } }))
  on('session.usage', () => ({ value: usage }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.measure', (_: unknown, e: any) => ({ changed: e.changed }))
  on('turn.complete', (_: unknown, e: any) => ({ text: e.answer }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_: unknown, e: any) => { toasts.push(e.text); return { value: undefined } })
  return toasts
}
const start = ($: any) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
const texts = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join(' | ')

test('the bar shows both limits and the context on every surface', async ($: any, on: any) => {
  engine(on)
  await start($)
  await $.session.measure({ ...measured(42, 31), changed: ['rateLimits'] })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const all = await texts(ui)
    for (const want of ['5-hour', '42%', '2h', 'Weekly', '31%', '3d', 'Context', '38%']) expect(all).toContain(want)
    await ui.unmount()
  }
})

test('what does not fit in the bar goes first, and the figures stay', async ($: any, on: any) => {
  engine(on)
  await start($)
  await $.session.measure({ ...measured(20, 38), changed: ['rateLimits'] })
  for (const [surface, bodyColumns, resets, pace] of [['desktop', 80, true, true], ['desktop', 60, true, false], ['mobile', 34, false, false], ['terminal', 120, true, true], ['terminal', 60, false, false]] as const) {
    const ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns } })
    const all = await texts(ui)
    for (const want of ['20%', '38%', 'Context']) expect(all).toContain(want)
    expect([surface, bodyColumns, all.includes('| 2h'), all.includes('On track') || all.includes('Room to spare')]).toEqual([surface, bodyColumns, resets, pace])
    await ui.unmount()
  }
})

test('the pane shows pace, resets, context, tokens and the cost as an estimate', async ($: any, on: any) => {
  engine(on)
  await start($)
  await $.session.measure({ ...measured(90, 31), changed: ['rateLimits'] })
  await $.turn.complete({ answer: 'x', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', usage: { model: 'm', input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 20_000, cache_creation_input_tokens: 3000 } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const all = await texts(ui)
    for (const want of ['5-hour limit', '90%', 'Ahead of pace', 'before it resets', 'Resets in 2 h', 'Behind pace', '76k of 200k tokens', '4k', '20k', '500', 'estimated', '$1.23']) expect(all).toContain(want)
    await ui.unmount()
  }
})

test('the day total shows only when it holds more than this session', async ($: any, on: any) => {
  const d = new Date(START)
  const key = `day:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  engine(on, undefined, { [key]: { sent: 126_300, cached: 4_200_000, received: 24_100, turns: 31 } })
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await texts(ui)).toContain('126k sent, 4.2M re-read from cache, 24.1k received')
  await ui.unmount()
})

test('without other sessions there is no day total', async ($: any, on: any) => {
  engine(on)
  await start($)
  await $.turn.complete({ answer: 'x', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', usage: { model: 'm', input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await texts(ui)).not.toContain('Today, all sessions')
  await ui.unmount()
})

test('nothing is drawn before there is a figure', async ($: any, on: any) => {
  engine(on)
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /5-hour/ })).toBeUndefined()
  await ui.unmount()
})

test('a limit kept from before is dropped once its reset has passed', async ($: any, on: any) => {
  engine(on, undefined, { limits: { at: START - 6 * HOUR, limits: [{ kind: 'five_hour', used: 88, resetsAt: START - HOUR }, { kind: 'seven_day', used: 20, resetsAt: START + 48 * HOUR }] } })
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const all = await texts(ui)
  expect(all).not.toContain('88%')
  expect(all).toContain('20%')
  expect(all).toContain('Last seen 6 h ago')
  await ui.unmount()
})

test('each alert is shown once per window', async ($: any, on: any) => {
  const toasts = engine(on)
  await start($)
  for (const five of [70, 76, 80, 91, 92, 100]) await $.session.measure({ ...measured(five, 10), changed: ['rateLimits'] })
  expect(toasts).toEqual([
    '5-hour limit is 76% used. It resets in 2 h.',
    '5-hour limit is 91% used. It resets in 2 h.',
    '5-hour limit reached. It resets in 2 h.',
  ])
})

test('the context alert is shown once until there is room again', async ($: any, on: any) => {
  const toasts = engine(on)
  await start($)
  for (const full of [50, 81, 85, 90, 30, 82]) await $.session.measure({ ...measured(10, 10, full), changed: ['context'] })
  expect(toasts.length).toBe(2)
  expect(toasts[0]).toContain('81% of the context')
})

test('alerts can be turned off', { options: { alerts: false } }, async ($: any, on: any) => {
  const toasts = engine(on)
  await start($)
  await $.session.measure({ ...measured(99, 99, 95), changed: ['rateLimits'] })
  expect(toasts).toEqual([])
})

test('the bar hides, and the command brings it back', async ($: any, on: any) => {
  engine(on)
  await start($)
  await $.session.measure({ ...measured(42, 31), changed: ['rateLimits'] })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'bar' })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await band.find({ type: 'Text', text: /5-hour/ })).toBeUndefined()
  const run = { command: 'tokenpulse', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } }
  expect((await $.command.run({ ...run, args: 'bar' })).text).toBe('TokenPulse bar is on.')
  expect(await band.find({ type: 'Text', text: /5-hour/ })).toBeDefined()
  expect((await $.command.run({ ...run, args: '' })).text).toContain('5-hour limit: 42% used, resets in 2 h')
  await band.unmount(); await pane.unmount()
})

test('odd limit names and values are harmless', async ($: any, on: any) => {
  engine(on)
  await start($)
  await $.session.measure({ context: { window: 0 }, rateLimits: [{ kind: '__proto__', percentUsed: 12 }, { kind: 'constructor', percentUsed: 150, resetsAt: 'soon' }, { kind: 'five_hour', percentUsed: NaN }], changed: ['rateLimits'] })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const all = await texts(ui)
    expect(all).toContain('constructor limit')
    expect(all).not.toContain('NaN')
    await ui.unmount()
  }
})
