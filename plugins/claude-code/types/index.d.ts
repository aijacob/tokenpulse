/** One limit as Claude reported it: a kind, how much is used, and when it resets. */
export type Limit = { kind: string; used: number; resetsAt: number | null }
/** The limits last seen. `isLive` is false for a reading kept from an earlier session. */
export type Reading = { limits: Limit[]; at: number; isLive: boolean }
export type Context = { tokens: number; window: number; percent: number }
/** Token counts only: never any text. */
export type Tokens = { sent: number; cached: number; received: number; turns: number }

/** What one reply cost: points of the 5-hour and weekly limits, and which 5-hour window it was in. */
export type ReplyCost = { window: number; session: number; weekly: number | null }
/** What the last button did, with a link to go on with. Never holds any of the conversation. */
export type Notice = { text: string; href: string | null; name: string | null; isShowingText: boolean }
export type View = 'usage' | 'switch'

declare module 'claude-code' {
  interface PluginState {
    tokenpulse: {
      reading: Shaped<Reading | null>
      context: Shaped<Context | null>
      cost: Shaped<number | null>
      cacheUntil: Shaped<number | null>
      session: Shaped<Tokens>
      today: Shaped<Tokens>
      now: Shaped<number>
      isBarOn: Shaped<boolean>
      replies: Shaped<ReplyCost[]>
      view: Shaped<View>
      task: Shaped<string>
      ownTask: Shaped<string>
      notice: Shaped<Notice | null>
    }
  }
}
