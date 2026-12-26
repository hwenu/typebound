import { revisions } from "../correlation.js"
import type { Planned } from "../compose.js"
import type { Awaitable, Key } from "../effects.js"
import { TypeboundError, type Data, type Schema } from "../schema.js"

type Delivery<P> = { id: string; payload: P; attempt: number }
type Outcome = "done" | "retry"
export type Carrier<C = unknown, N extends string = string> = {
  readonly name: N
  readonly key: symbol
  readonly deliver: (ctx: C, delivery: Delivery<unknown>) => Promise<Outcome>
}
export type Carriers<C = unknown> = {
  readonly bindings?: readonly Key<"job">[]
  readonly deliver: (ctx: C, kind: string, delivery: Delivery<unknown>) => Promise<Outcome>
}

/** Validate again at the storage boundary using the original job declaration. */
export function carrier<const N extends string, P extends Data, const R extends Outcome, C = unknown>(
  job: Key<"job", N> & { payload: Schema<P> },
  handle: (ctx: C, delivery: Delivery<NoInfer<P>>) => Awaitable<R>,
): Carrier<C, N> {
  if (job.kind !== "job" || typeof handle !== "function" || typeof job.payload?.parse !== "function")
    throw new TypeboundError("composition", "A carrier requires a declared job and handler")
  async function deliver(ctx: C, delivery: Delivery<unknown>): Promise<Outcome> {
    const payload = job.payload.parse(delivery.payload)
    const outcome = await handle(ctx, { ...delivery, payload })
    if (outcome !== "done" && outcome !== "retry")
      throw new TypeboundError("transition", "Invalid outcome for " + job.name)
    return outcome
  }
  return Object.freeze({ name: job.name, key: job.key, deliver })
}

type Plan = { readonly effects: readonly Key<string>[] }
type Source = { name: string; readonly actions?: readonly Plan[]; readonly reactions?: readonly Plan[] }
type JobNames<M extends readonly Source[]> = Extract<Planned<M>, Key<"job">>["name"]
type Complete<M extends readonly Source[], N> = [Exclude<JobNames<M>, N>] extends [never]
  ? unknown
  : { "Missing carriers": Exclude<JobNames<M>, N> }

export function carriersFor<const M extends readonly Source[], C = unknown, const N extends string = never>(
  modules: M,
  handlers: readonly Carrier<C, N>[] & NoInfer<Complete<M, N>>,
): Carriers<C> {
  const byName = new Map<string, Carrier<C>>()
  for (const handler of handlers) {
    if (byName.has(handler.name)) throw new TypeboundError("composition", "Duplicate carrier for " + handler.name)
    if (typeof handler.deliver !== "function")
      throw new TypeboundError("composition", "Invalid carrier for " + handler.name)
    byName.set(handler.name, handler)
  }
  for (const m of modules)
    for (const plan of [...(m.actions ?? []), ...(m.reactions ?? [])])
      for (const effect of plan.effects) {
        if (effect.kind !== "job") continue
        const handler = byName.get(effect.name)
        if (!handler)
          throw new TypeboundError("composition", "Missing carrier for " + effect.name + " in " + m.name)
        if (handler.key !== effect.key)
          throw new TypeboundError("composition", "Conflicting carrier for " + effect.name)
      }
  async function deliver(ctx: C, kind: string, delivery: Delivery<unknown>) {
    const handler = byName.get(kind)
    if (!handler) throw new TypeboundError("composition", 'no carrier registered for errand kind "' + kind + '"')
    return handler.deliver(ctx, delivery)
  }
  const bindings = Array.from(byName.values(), ({ name, key }): Key<"job"> =>
    Object.freeze({ kind: "job", name, key }),
  )
  const registry = Object.freeze({ deliver, bindings: Object.freeze(bindings) })
  const revision = revisions.get(modules)
  if (revision) revisions.set(registry, revision)
  return registry
}
