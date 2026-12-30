import type { Config, Live } from "#modules/run/service.js"

/** What Typebound uses of a Durable Object's `ctx.storage`. The object has to be one with SQLite. */
export type Storage = {
  readonly sql: {
    readonly exec: (
      statement: string,
      ...values: (string | number | null)[]
    ) => { readonly toArray: () => Record<string, unknown>[] }
  }
  /** Cloudflare runs these one at a time, so whatever else is in this object can use the same storage. */
  readonly transaction: <T>(work: () => Promise<T>) => Promise<T>
  readonly getAlarm: () => Promise<number | null>
  readonly setAlarm: (at: number) => Promise<void>
  readonly deleteAlarm: () => Promise<void>
}

export type Settings<A> = Omit<Config<A>, "store">
export type Durable<A> = Live<A> & {
  /** Call this from the object's own `alarm()`. It does what is due, and sets the alarm for whatever is next. */
  readonly alarm: () => Promise<void>
}
