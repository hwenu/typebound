import type { Entry, Live } from "#modules/run/service.js"
import { historyTable } from "#modules/stores/service.js"
import type { Collected } from "./collect.js"
import type { WideEvent } from "./types.js"
import type { Metrics } from "./metrics.js"

type Evidence = {
  readonly live: Pick<Live<unknown>, "engine">
  readonly signals: Pick<Collected, "events" | "spans">
  readonly metrics?: Metrics
}

/**
 * Check the four signals against each other: wide events, traces, metrics and the saved history.
 * Each is counted separately, so a missing or invented one shows up. Gives back every mismatch.
 */
export async function audit({ live, signals, metrics }: Evidence): Promise<string[]> {
  const { engine } = live
  const rows = await engine.store.transaction((tx) =>
    tx.find(historyTable, { match: {}, order: ["at", "oldest"], limit: 1_000_000 }),
  )
  const saved = rows.map((row): Saved => ({
    operation: String(row["operation"]),
    trace: String(row["trace"]),
    because: row["because"],
  }))
  return [
    ...countsAgree(engine.attempts, signals.events),
    ...tracesAgree(signals),
    ...(metrics ? metricsAgree(signals.events, metrics) : []),
    ...historyAgrees(signals.events, saved),
  ]
}

type Saved = Pick<Entry, "operation" | "trace"> & { because: unknown }
type Signals = Evidence["signals"]

function countsAgree(attempts: ReadonlyMap<string, number>, events: Signals["events"]): string[] {
  const names = new Set([...attempts.keys(), ...events.map(({ name }) => name)])
  return [...names].flatMap((name) => {
    const tried = attempts.get(name) ?? 0
    const told = events.filter((event) => event.name === name).length
    return tried === told ? [] : [`${name} was attempted ${tried} times but has ${told} wide events.`]
  })
}

function tracesAgree({ events, spans }: Signals): string[] {
  const found: string[] = []
  const byId = new Map(spans.map((span) => [span.span, span]))
  if (byId.size !== spans.length) found.push(`${spans.length - byId.size} spans were sent twice.`)
  for (const event of events) {
    const root = byId.get(event.span)
    if (!root) found.push(`${event.name} has a wide event but no span in trace ${event.trace}.`)
    else if (root.trace !== event.trace || root.name !== event.name)
      found.push(`${event.name} is linked to a span for ${root.name}.`)
  }
  const roots = new Set(events.map((event) => event.span))
  for (const span of spans) {
    const parent = span.parent === null ? undefined : byId.get(span.parent)
    if (!roots.has(span.span) && !parent) found.push(`The span ${span.name} has lost its parent.`)
    if (parent && parent.trace !== span.trace)
      found.push(`The span ${span.name} is in a different trace from its parent.`)
    if ((span.status === "error") !== (span.outcome === "Broken"))
      found.push(`The span ${span.name} is ${span.status}, but it ended as ${span.outcome}.`)
  }
  return found
}

function metricsAgree(events: Signals["events"], metrics: Metrics): string[] {
  const { attempts } = metrics.read()
  const keys = new Set([...attempts, ...events].map(({ name, outcome }) => `${name} ending as ${outcome}`))
  return [...keys].flatMap((key) => {
    const same = ({ name, outcome }: { name: string; outcome: string }) => `${name} ending as ${outcome}` === key
    const told = events.filter(same).length
    const counted = attempts.filter(same).reduce((sum, { count }) => sum + count, 0)
    return told === counted ? [] : [`${key} has ${told} wide events but the metrics say ${counted}.`]
  })
}

function savedBy({ kind, name, outcome, event, then, could, repeat }: WideEvent): readonly string[] {
  if (could || repeat) return []
  // An answer that came too late moves nothing, but it is still written down.
  if (kind === "outside") return event === null && !["unsure", "Broken"].includes(outcome) ? [name] : then
  return event === null ? [] : [name, ...then]
}

/** What was saved is the truth. Every success has exactly its own entries, and a refusal has none. */
function historyAgrees(events: Signals["events"], saved: readonly Saved[]): string[] {
  const expected = events.flatMap((event) =>
    savedBy(event).map((operation) => `${operation} in trace ${event.trace}`),
  )
  const actual = saved.map(({ operation, trace }) => `${operation} in trace ${trace}`)
  return [...new Set([...expected, ...actual])].flatMap((key) => {
    const told = expected.filter((one) => one === key).length
    const kept = actual.filter((one) => one === key).length
    return told === kept ? [] : [`${key} was saved ${kept} times, but the signals say ${told}.`]
  })
}
