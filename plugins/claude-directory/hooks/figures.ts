// The sums and wording behind what TokenPulse draws. No engine calls, so tests can check them.

import type { Context, Limit, Reading, ReplyCost, Tokens } from '../types'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

// How long each limit's window lasts. A kind that is not here is shown without a pace.
const WINDOWS: Record<string, { name: string; ms: number }> = {
  five_hour: { name: '5-hour', ms: 5 * HOUR },
  seven_day: { name: 'Weekly', ms: 7 * DAY },
}
export const limitName = (kind: string): string =>
  Object.hasOwn(WINDOWS, kind) ? WINDOWS[kind]!.name : kind === 'spend_limit' ? 'Spend' : kind.replace(/_/g, ' ')

// The same rules as the browser extension's src/lib/pace.js; tests/plugin.mjs keeps them equal.
export type Pace = 'ahead' | 'ontrack' | 'behind' | 'done' | 'unknown'
const AHEAD_MARGIN = 5
const BEHIND_MARGIN = 10
const EARLY = 3
export function paceStatus(used: number, elapsed: number | null): Pace {
  if (!Number.isFinite(used)) return 'unknown'
  if (used >= 100) return 'done'
  if (elapsed === null || !Number.isFinite(elapsed) || elapsed < EARLY) return used >= 50 ? 'ahead' : 'unknown'
  const diff = used - elapsed
  if (diff >= AHEAD_MARGIN) return 'ahead'
  if (diff <= -BEHIND_MARGIN) return 'behind'
  return 'ontrack'
}
export const PACE_TEXT: Record<Pace, string> = {
  ahead: 'Ahead of pace',
  ontrack: 'On track',
  behind: 'Behind pace, room to spare',
  done: 'Limit reached',
  unknown: 'Too early to tell',
}

/** How much of the window has passed, 0 to 100, or null when it is not known. */
export function elapsed(limit: Limit, now: number): number | null {
  if (limit.resetsAt === null || !Object.hasOwn(WINDOWS, limit.kind)) return null
  const { ms } = WINDOWS[limit.kind]!
  return Math.min(100, Math.max(0, ((ms - (limit.resetsAt - now)) / ms) * 100))
}
export const paceOf = (limit: Limit, now: number): Pace => paceStatus(limit.used, elapsed(limit, now))

/**
 * What fits on one row of the bar, the least needed left out first. Widths are in cells; the app's were
 * measured on claude.ai, where text is proportional and buttons are padded (one cell is about 8.4 px).
 */
export function barParts(limits: number, hasContext: boolean, room: number, isTerminal: boolean): { switchAI: boolean; bars: boolean; resets: boolean; pace: boolean } {
  const w = isTerminal ? { limit: 13, bar: 7, reset: 7, context: 13, details: 9, switchAI: 11, pace: 15 } : { limit: 12, bar: 7, reset: 6.5, context: 12.5, details: 9.5, switchAI: 11.5, pace: 8.5 }
  let left = room - limits * w.limit - (hasContext ? w.context : 0) - w.details
  const take = (need: number) => left >= need && ((left -= need), true)
  const switchAI = take(w.switchAI)
  const bars = switchAI && take(limits * w.bar)
  const resets = bars && take(limits * w.reset)
  return { switchAI, bars, resets, pace: resets && limits > 0 && take(w.pace) }
}

/** One word for all the limits: the fastest one decides. Null while none can be judged. */
export function barPace(limits: Limit[], now: number): { text: string; isFast: boolean } | null {
  const all = limits.map(l => paceOf(l, now))
  if (all.includes('done')) return { text: 'Limit reached', isFast: true }
  if (all.includes('ahead')) return { text: 'Ahead of pace', isFast: true }
  if (all.includes('ontrack')) return { text: 'On track', isFast: false }
  return all.includes('behind') ? { text: 'Room to spare', isFast: false } : null
}

/** How long before the reset the limit runs out at the average rate so far; null when it lasts. */
export function shortBy(limit: Limit, now: number): number | null {
  const gone = elapsed(limit, now)
  if (gone === null || gone < 10 || limit.used <= 0 || limit.used >= 100 || limit.resetsAt === null) return null
  const spent = (gone / 100) * WINDOWS[limit.kind]!.ms
  const lasts = (spent / limit.used) * (100 - limit.used)
  const short = limit.resetsAt - now - lasts
  return short >= 5 * MIN ? short : null
}

const windowOf = (l: Limit): number => (l.resetsAt === null ? 0 : Math.round(l.resetsAt / (10 * MIN)))
/** What a reply cost, from the limits before and after it; null when the window changed under it. */
export function replyCost(before: Limit[], after: Limit[]): ReplyCost | null {
  const pick = (list: Limit[], kind: string) => list.find(l => l.kind === kind)
  const [b, a] = [pick(before, 'five_hour'), pick(after, 'five_hour')]
  if (!b || !a || windowOf(a) !== windowOf(b) || a.used < b.used) return null
  const [wb, wa] = [pick(before, 'seven_day'), pick(after, 'seven_day')]
  const weekly = wb && wa && windowOf(wa) === windowOf(wb) && wa.used >= wb.used ? wa.used - wb.used : null
  return { window: windowOf(a), session: a.used - b.used, weekly }
}
/** Replies left in the 5-hour limit if the next ones cost what the last few did; at least two are needed. */
export function repliesLeft(costs: ReplyCost[], limits: Limit[]): { n: number; from: number } | null {
  const l = limits.find(x => x.kind === 'five_hour')
  if (!l || l.used >= 100) return null
  const recent = costs.filter(c => c.window === windowOf(l) && c.session > 0).slice(-8)
  if (recent.length < 2) return null
  const each = recent.reduce((sum, c) => sum + c.session, 0) / recent.length
  return { n: Math.floor((100 - l.used) / each), from: recent.length }
}
export const points = (n: number): string => (n === 0 ? 'under 1%' : `${Math.round(n * 10) / 10}%`)

export function duration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'now'
  const m = Math.round(ms / MIN)
  if (m < 1) return 'under a minute'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`
}
/** The short form for the bar: 2h 10m, 3d 4h. */
export const brief = (ms: number): string =>
  duration(ms).replace(/ min\b/, 'm').replace(/ h\b/, 'h').replace(/ d\b/, 'd')

export function count(n: number): string {
  if (n < 1000) return String(Math.round(n))
  if (n < 999_500) return `${(n / 1000).toFixed(n < 99_950 ? 1 : 0).replace(/\.0$/, '')}k`
  return `${(n / 1e6).toFixed(n < 99.95e6 ? 1 : 0).replace(/\.0$/, '')}M`
}
export const percent = (n: number): string => `${n > 0 && n < 1 ? '<1' : Math.floor(n)}%`

/** What Claude reported, kept to well-formed limits only. */
export function readLimits(raw: readonly { kind: string; percentUsed: number; resetsAt?: string }[]): Limit[] {
  return raw
    .filter(r => typeof r.kind === 'string' && Number.isFinite(r.percentUsed))
    .slice(0, 8)
    .map(r => {
      const at = r.resetsAt === undefined ? NaN : Date.parse(r.resetsAt)
      return { kind: r.kind.slice(0, 40), used: Math.max(0, r.percentUsed), resetsAt: Number.isFinite(at) ? at : null }
    })
}
/** A limit whose reset has passed says nothing about the new window, so it is left out. */
export const current = (reading: Reading | null, now: number): Limit[] =>
  (reading?.limits ?? []).filter(l => l.resetsAt === null || l.resetsAt > now)

export const NONE: Tokens = { sent: 0, cached: 0, received: 0, turns: 0 }
export function addTurn(
  t: Tokens,
  u: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number },
  isMain: boolean,
): Tokens {
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0)
  return {
    sent: t.sent + n(u.input_tokens) + n(u.cache_creation_input_tokens),
    cached: t.cached + n(u.cache_read_input_tokens),
    received: t.received + n(u.output_tokens),
    turns: t.turns + (isMain ? 1 : 0),
  }
}
export function tokensLine(t: Tokens): string {
  return `${count(t.sent)} sent, ${count(t.cached)} re-read from cache, ${count(t.received)} received`
}
export const dayKey = (now: number): string => {
  const d = new Date(now)
  return `day:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The highest threshold a limit has passed, or null. */
export const passed = (used: number): 75 | 90 | 100 | null => (used >= 100 ? 100 : used >= 90 ? 90 : used >= 75 ? 75 : null)

/** The figures as plain lines, for places that draw nothing. */
export function summary(limits: Limit[], context: Context | null, now: number): string {
  const lines = limits.map(l => {
    const reset = l.resetsAt === null ? '' : `, resets in ${duration(l.resetsAt - now)}`
    const pace = elapsed(l, now) === null ? '' : `. ${PACE_TEXT[paceOf(l, now)]}`
    return `${limitName(l.kind)} limit: ${percent(l.used)} used${reset}${pace}.`
  })
  if (context) lines.push(`Context: ${percent(context.percent)} full, ${count(context.tokens)} of ${count(context.window)} tokens.`)
  return lines.join('\n')
}
