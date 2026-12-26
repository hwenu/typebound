import type { Awaitable, Effect, Followup, Step } from "./effects.js"
import type { Access, Answer, Call, Given, Operation } from "./host.js"
import { named, type Data, type Schema } from "./schema.js"
import { run, refused, type Program, type Runtime } from "./runtime.js"

type Check = boolean | { about: Data }
type Facts<I, F> = Given<I> & { facts: F }
type Rule<G, C extends string, W, E extends readonly Effect[]> = readonly [
  reason: C,
  applies: (given: G) => Check,
  count?: (given: G) => readonly Followup<W, E>[],
]
type Spec<R, W, I extends Data, F, C extends string, E extends readonly Effect[], T extends Data> = {
  name: string
  needs: Access
  input: Schema<I>
  scope?: (given: { input: I }) => string
  reads: (db: R, given: Given<I>) => Awaitable<F>
  refuse: readonly Rule<Facts<I, F>, C, W, NoInfer<E>>[]
  effects: E
  change: (given: Facts<I, F>) => readonly Step<W, NoInfer<E>, NoInfer<T>>[]
  receipt: Schema<T>
  file?: (given: Given<I> & { receipt: T }) => string
}

export type Action<R, W extends R, I extends Data, O extends Data> = Operation<I> & {
  invoke: (tx: W, env: Runtime<R, W>, call: Call<I>, system: boolean) => Promise<Answer<O, string>>
}

type Built<R, W extends R, I extends Data, O extends Data, N extends string, S, E, C extends string, A> = Action<
  R,
  W,
  I,
  O
> & { readonly name: N; readonly input: S; readonly effects: E; readonly reasons: readonly C[]; readonly needs: A }

export function actions<R, W extends R>() {
  function action<
    const N extends string,
    const A extends Access,
    S extends Schema<Data>,
    I extends Data,
    F,
    const E extends readonly Effect[],
    T extends Data,
    O extends Data,
    const C extends string = never,
  >(
    spec: Spec<R, W, I, F, C, E, T> & {
      name: N
      needs: A
      input: S
      result: (db: R, given: Given<I> & { receipt: T }) => Awaitable<O>
    },
  ): Built<R, W, I, O, N, S, E, C, A>
  function action<
    const N extends string,
    const A extends Access,
    S extends Schema<Data>,
    I extends Data,
    F,
    const E extends readonly Effect[],
    T extends Data,
    const C extends string = never,
  >(
    spec: Spec<R, W, I, F, C, E, T> & { name: N; needs: A; input: S; result?: never },
  ): Built<R, W, I, T, N, S, E, C, A>
  function action<
    I extends Data,
    F,
    C extends string,
    E extends readonly Effect[],
    T extends Data,
    O extends Data,
  >(
    spec: Spec<R, W, I, F, C, E, T> & { result?: (db: R, given: Given<I> & { receipt: T }) => Awaitable<O> },
  ): Action<R, W, I, T | O> {
    spec = { ...spec }
    named(spec.name)
    const rules = spec.refuse.map(([code, applies, count]) => ({ code, applies, count }))
    const metadata: Operation<I> = {
      kind: "action",
      name: spec.name,
      needs: spec.needs,
      input: spec.input,
      resource: (raw) => spec.scope?.({ input: spec.input.parse(raw) }),
      details: Object.freeze({
        receipt: spec.receipt,
        counts: Object.freeze(rules.filter((r) => r.count).map((r) => r.code)),
        result: spec.result ? "opaque" : "receipt",
      }),
      reasons: Object.freeze(rules.map(({ code }) => code)),
      effects: Object.freeze([...spec.effects]),
    }
    const program: Program<R, W, I, T, T | O> = {
      ...metadata,
      parse: (raw) => spec.input.parse(raw),
      async prepare(db, given, omit, attempt) {
        attempt?.at("reads")
        const all = { ...given, facts: await spec.reads(db, given) }
        for (const { code, applies, count } of rules) {
          if (omit(code)) continue
          attempt?.rule(code)
          const answer = applies(all)
          attempt?.complete(!!answer)
          if (answer)
            return {
              blocked: true,
              reason: refused(code, typeof answer === "boolean" ? undefined : answer.about),
              count: count?.(all) ?? [],
            }
        }
        attempt?.at("plan")
        return { blocked: false, steps: spec.change(all) }
      },
      file: (given, receipt) => spec.file?.({ ...given, receipt }) ?? given.actor.scope,
      receipt: (raw) => spec.receipt.parse(raw),
      present: async (db, given, receipt) => (spec.result ? spec.result(db, { ...given, receipt }) : receipt),
    }
    return Object.freeze({
      ...metadata,
      invoke: (tx: W, env: Runtime<R, W>, call: Call<I>, system: boolean) => run(tx, env, program, call, system),
    })
  }
  return action
}
