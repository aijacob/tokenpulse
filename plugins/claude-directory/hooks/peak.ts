// Claude's published peak hours: weekdays 05:00 to 11:00 Pacific time, when chats on Free, Pro and Max
// use the 5-hour limit faster. Sources and wording: src/lib/peak.js, which tests/plugin.mjs compares
// this with. Claude Code on Pro and Max is exempt.

const HOUR = 3_600_000
const ZONE = 'America/Los_Angeles'

function pacific(t: number): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hourCycle: 'h23', weekday: 'short', hour: 'numeric' }).formatToParts(new Date(t))
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  return { day: get('weekday'), hour: Number(get('hour')) }
}
const isPeak = (t: number): boolean => {
  const { day, hour } = pacific(t)
  return day !== 'Sat' && day !== 'Sun' && hour >= 5 && hour < 11
}

/** Whether it is peak now, and how long until that changes; null where the time zone is unknown. */
export function peak(now: number): { isOn: boolean; changesIn: number } | null {
  try {
    const isOn = isPeak(now)
    // Both ends fall on the hour, in every time zone Pacific time is compared with.
    for (let t = Math.floor(now / HOUR) * HOUR + HOUR; t <= now + 5 * 24 * HOUR; t += HOUR) if (isPeak(t) !== isOn) return { isOn, changesIn: t - now }
  } catch { /* no time zone data */ }
  return null
}
