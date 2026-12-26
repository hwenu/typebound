import type { Awaitable, Effect, Event, Followup, Key, Message } from "./effects.js"
import type { Actor } from "./host.js"
import { named, type Data } from "./schema.js"

type EventContext = { actor: Actor; now: number }
type Received<P> = EventContext & { payload: P }

export type Guard<R, N extends string = string, C extends string = string> = {
  readonly event: Key<"event", N>
  readonly reason: C
  readonly blocks: (db: R, ctx: EventContext, message: Message<"event">) => Awaitable<boolean>
}
export type Reaction<W, N extends string = string, E extends Effect = Effect> = {
  readonly event: Key<"event", N>
  readonly effects: readonly E[]
  readonly plan: (ctx: EventContext, message: Message<"event">, receipt: Data) => readonly Followup<W>[]
}

export function guards<R>() {
  return function guard<N extends string, P extends Data, const C extends string>(
    event: Event<N, P>,
    reason: C,
    blocks: (db: R, given: Received<NoInfer<P>>) => Awaitable<boolean>,
  ): Guard<R, N, C> {
    named(reason)
    return Object.freeze({
      event,
      reason,
      blocks: (db: R, ctx: EventContext, message: Message<"event">) =>
        blocks(db, { ...ctx, payload: event.payload.parse(message.payload) }),
    })
  }
}

export function reactions<W>() {
  return function when<N extends string, P extends Data, const E extends readonly (Key<"job"> | Key<"write">)[]>(
    event: Event<N, P>,
    spec: {
      effects: E
      change: (given: Received<NoInfer<P>> & { receipt: Data }) => readonly Followup<W, NoInfer<E>>[]
    },
  ): Reaction<W, N, E[number]> {
    spec = { ...spec }
    return Object.freeze({
      event,
      effects: Object.freeze([...spec.effects]),
      plan: (ctx: EventContext, message: Message<"event">, receipt: Data) =>
        spec.change({ ...ctx, payload: event.payload.parse(message.payload), receipt }),
    })
  }
}
