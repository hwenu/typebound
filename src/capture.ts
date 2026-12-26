import type { Observation, Observer } from "./observation.js"
import { TypeboundError } from "./schema.js"
export type Snapshot = {
  readonly records: readonly Observation[]
  readonly dropped: number
  readonly sampled?: boolean
}
export function memoryObserver({ limit = 1024 }: { limit?: number } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 0)
    throw new TypeboundError("request", "Expected a nonnegative capture limit")
  const records: Observation[] = []
  let dropped = 0
  const observe: Observer = (record) => {
    if (records.length < limit) records.push(record)
    else dropped++
  }
  return Object.freeze({
    observe,
    snapshot(): Snapshot {
      return Object.freeze({ records: Object.freeze([...records]), dropped })
    },
    reset() {
      records.length = 0
      dropped = 0
    },
  })
}
