import type { Sink, WideEvent } from "./signal.js"

/** How many, and how long. `buckets[n]` counts the attempts that took up to `limits[n]` milliseconds. */
export type Measure = {
  readonly name: string
  readonly kind: WideEvent["kind"]
  readonly outcome: string
  readonly group: WideEvent["group"]
  readonly count: number
  readonly ms: number
  readonly buckets: readonly number[]
}
/** A running total of a number the plan marked as logged, such as tokens or cost. */
export type Total = { readonly name: string; readonly field: string; readonly total: number }
export type Metrics = Sink & { readonly read: () => { attempts: readonly Measure[]; totals: readonly Total[] } }

export const limits: readonly number[] = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]

/**
 * Add the wide events up. Labels are only ever names from the plan, never ids or people,
 * so the number of series can't run away.
 */
export function metrics(): Metrics {
  const attempts = new Map<string, Measure>()
  const totals = new Map<string, Total>()

  function event({ name, kind, outcome, group, ms, logged, could, repeat }: WideEvent) {
    const key = JSON.stringify([name, kind, outcome])
    const last = attempts.get(key) ?? {
      name,
      kind,
      outcome,
      group,
      count: 0,
      ms: 0,
      buckets: [...limits, 0].map(() => 0),
    }
    const slot = limits.findIndex((limit) => ms <= limit)
    const buckets = last.buckets.map((count, at) =>
      at === (slot === -1 ? limits.length : slot) ? count + 1 : count,
    )
    attempts.set(key, { ...last, count: last.count + 1, ms: last.ms + ms, buckets })
    if (kind !== "outside" || could || repeat) return
    for (const [field, value] of Object.entries(logged)) {
      if (typeof value !== "number") continue
      const total = (totals.get(`${name} ${field}`)?.total ?? 0) + value
      totals.set(`${name} ${field}`, { name, field, total })
    }
  }

  return { event, read: () => ({ attempts: [...attempts.values()], totals: [...totals.values()] }) }
}
