/** One limit as Claude reported it: a kind, how much is used, and when it resets. */
export type Limit = { kind: string; used: number; resetsAt: number | null }
/** The limits last seen. `isLive` is false for a reading kept from an earlier session. */
export type Reading = { limits: Limit[]; at: number; isLive: boolean }
export type Context = { tokens: number; window: number; percent: number }
/** Token counts only: never any text. */
export type Tokens = { sent: number; cached: number; received: number; turns: number }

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
    }
  }
}
