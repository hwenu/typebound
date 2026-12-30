import { ok, okSync } from "#modules/result/service.js"
import type { Actor } from "#modules/language/role.js"
import type { Layout } from "#modules/plan/types.js"
import type { Sink, WideEvent } from "#modules/signals/types.js"
import type { Store } from "#modules/stores/types.js"
import { groupOf } from "./answers.js"
import type { HandWritten } from "./perform.js"
import { trail, type Trail } from "./internal/trail.js"

/** One plan, joined to a database, the code it needed and somewhere to send signals. */
export type Engine = {
  readonly plan: Layout
  readonly store: Store
  readonly work: HandWritten
  readonly sinks: readonly Sink[]
  readonly clock: () => number
  readonly ids: () => string
  readonly onBroken: (error: unknown, about: string) => void
  /** Counted on the way in, apart from the signals, so the two can be checked against each other. */
  readonly attempts: Map<string, number>
}

type About = Pick<WideEvent, "kind" | "name" | "thing" | "id" | "request" | "could" | "tries"> & {
  readonly actor: Actor
}
export type Result = Pick<WideEvent, "outcome"> &
  Partial<
    Pick<WideEvent, "id" | "from" | "to" | "because" | "in" | "event" | "then" | "repeat" | "logged" | "group">
  >

const nothing = { from: null, to: null, because: null, in: null, event: null, then: [], repeat: false, logged: {} }

/** Run one attempt and record it once: one wide event and its spans, however it ends. */
export async function observed<T>(
  engine: Engine,
  about: About,
  from: { trace: string; parent: string | null },
  work: (trail: Trail, span: string) => Promise<{ value: T; result: Result }>,
  broken: (error: unknown) => T,
): Promise<T> {
  const { attempts, clock } = engine
  attempts.set(about.name, (attempts.get(about.name) ?? 0) + 1)
  const steps = trail(from.trace, clock)
  const { actor, ...known } = about
  const at = clock()
  const kind = about.kind === "outside" ? "client" : "server"
  const attempt = await ok(() =>
    steps.time(
      about.name,
      kind,
      from.parent,
      (span) => work(steps, span),
      (done) => done.result.outcome,
    ),
  )
  if (!attempt.ok) engine.onBroken(attempt.error, about.name)
  const { value, result }: { value: T; result: Result } = attempt.ok
    ? attempt.value
    : { value: broken(attempt.error), result: { outcome: "Broken" } }
  const root = steps.spans.at(-1)
  emit(
    engine,
    {
      ...nothing,
      ...known,
      at,
      ms: root?.ms ?? 0,
      app: engine.plan.app.name,
      who: actor.id,
      roles: actor.roles,
      scope: actor.scope ?? null,
      group: result.outcome === "done" ? "done" : groupOf(result.outcome),
      ...result,
      trace: from.trace,
      span: root?.span ?? "",
      parent: from.parent,
    },
    steps,
  )
  return value
}

/** Signals never decide whether an operation works. A broken sink is reported and passed over. */
function emit({ sinks, onBroken }: Engine, event: WideEvent, { spans }: Trail) {
  for (const sink of sinks) {
    deliver(() => sink.event?.(event), onBroken)
    for (const span of [...spans].reverse()) deliver(() => sink.span?.(span), onBroken)
  }
}

function deliver(send: () => unknown, onBroken: Engine["onBroken"]) {
  const failed = (error: unknown) => onBroken(error, "telemetry")
  const sent = okSync(send)
  if (!sent.ok) return failed(sent.error)
  if (sent.value instanceof Promise) sent.value.catch(failed)
}
