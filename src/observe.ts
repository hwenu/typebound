import {
  consistentAccess,
  type Candidate,
  type Diagnostics,
  type Envelope,
  type Failure,
  type Observer,
  type Observation,
} from "./observation.js"
import { freeze } from "./manifest.js"
import { TypeboundError } from "./schema.js"

type Counters = { attempts: number; failed: number; dropped: number; pending: number }
const counters = new WeakMap<Observer, Counters>()
function stats(sink: Observer) {
  let counts = counters.get(sink)
  if (!counts) {
    counts = { attempts: 0, failed: 0, dropped: 0, pending: 0 }
    counters.set(sink, counts)
  }
  return counts
}
export function observerStats(sink: Observer) {
  return Object.freeze({ ...stats(sink) })
}

// A rejected or stuck sink must never reject or retain an unbounded number of calls.
function publish(sink: Observer, record: Observation, counts: Counters) {
  if (counts.pending >= 16) {
    counts.dropped++
    return
  }
  counts.pending++
  try {
    const response: unknown = sink(freeze(record))
    if (response && (typeof response === "object" || typeof response === "function")) {
      Promise.resolve(response).then(
        () => {
          counts.pending--
        },
        () => {
          counts.pending--
          counts.failed++
        },
      )
      return
    }
  } catch {
    counts.failed++
  }
  counts.pending--
}

function safe<T>(operation: () => T) {
  try {
    return operation()
  } catch {
    return undefined
  }
}
export function failure(error: unknown): Failure {
  const code = safe(() => (error instanceof TypeboundError ? error.code : undefined))
  switch (code) {
    case "schema":
    case "composition":
    case "plan":
    case "receipt":
    case "request":
    case "transition":
      return { outcome: "threw", error: code }
    default:
      return { outcome: "threw", error: "unknown" }
  }
}
function handle(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{32}$/.test(value)
}
// Metadata callbacks are synchronous. A JavaScript host can accidentally
// return a promise even when the TypeScript contract forbids it.
function synchronous<T>(read: () => T) {
  return safe(() => {
    const value = read()
    if (value && (typeof value === "object" || typeof value === "function") && "then" in value) {
      void Promise.resolve(value).catch(() => {})
      return undefined
    }
    return value
  })
}
function handles<C>(host: Diagnostics<C>, ctx: C) {
  const { trace, intent, execution } = synchronous(() => host.correlate?.(ctx)) ?? {}
  return {
    ...(handle(trace) && { trace }),
    ...(handle(intent) && { intent }),
    ...(handle(execution) && { execution }),
  }
}
export function begin<C>(host: Diagnostics<C>, ctx: C, revision: string | null) {
  const sink = host.observe
  if (typeof sink !== "function") return
  const counts = stats(sink)
  const sequence = ++counts.attempts
  const ids = host.correlate && safe(() => handles(host, ctx))
  const started = host.timer && synchronous(host.timer)
  return (finish: (envelope: Envelope) => Candidate) => {
    try {
      const ended = started !== undefined && host.timer ? synchronous(host.timer) : undefined
      const elapsed = typeof ended === "number" && typeof started === "number" ? ended - started : -1
      const record = finish({
        version: 1,
        revision,
        sequence,
        ...ids,
        ...(Number.isFinite(elapsed) && elapsed >= 0 && { durationMs: elapsed }),
      })
      if (consistentAccess(record)) publish(sink, record, counts)
      else counts.failed++
    } catch {
      counts.failed++
    }
  }
}
