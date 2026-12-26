import type { Awaitable } from "./effects.js"
import {
  authorize,
  context,
  identify,
  label,
  type Access,
  type Call,
  type Given,
  type Header,
  type Operation,
  type Ports,
  type Probe,
} from "./host.js"
import { named, record, type Data, type Schema } from "./schema.js"

export type Listing = Header & { readonly kind: "view"; readonly may: readonly Operation[] }
type Hint = "yes" | { no: string; about?: Data }
type WithHints<T, M extends string> = [M] extends [never]
  ? T
  : T extends readonly (infer Item)[]
    ? WithHints<Item, M>[]
    : T extends Data
      ? T & { may: Record<M, Hint> }
      : T

type Spec<R, N extends string, S extends Schema<Data>, I extends Data, T, M extends readonly Operation[]> = {
  name: N
  input: Schema<I> & S
  needs: Exclude<Access, "system">
  scope?: (given: { input: I }) => string
  show: (db: R, given: Given<I>) => Awaitable<T | null>
  may?: M
}

export type View<R, W extends R, I extends Data, T> = Listing & {
  inspect: (db: R, ports: Ports<R, W>, call: Call<I>, testing?: Probe) => Promise<T | null>
}

export function views<R, W extends R>() {
  function view<
    const N extends string,
    const A extends Exclude<Access, "system">,
    S extends Schema<Data>,
    I extends Data,
    T,
    const M extends readonly Operation[] = [],
  >(
    spec: Spec<R, N, S, I, T, M> & { needs: A },
  ): View<R, W, I, WithHints<T, M[number]["name"]>> & { readonly name: N; readonly input: S; readonly needs: A }
  function view<
    const N extends string,
    const A extends Exclude<Access, "system">,
    S extends Schema<Data>,
    I extends Data,
    T,
    const M extends readonly Operation[],
  >(spec: Spec<R, N, S, I, T, M> & { needs: A }) {
    spec = { ...spec }
    named(spec.name)
    const meta = {
      name: spec.name,
      input: spec.input,
      needs: spec.needs,
      may: Object.freeze([...(spec.may ?? [])]),
      resource: (raw: Data) => spec.scope?.({ input: spec.input.parse(raw) }),
    }
    async function inspect(db: R, ports: Ports<R, W>, call: Call<I>, testing?: Probe) {
      const input = spec.input.parse(call.input)
      const base = await identify(ports, db, spec.needs, call.scope ?? "", false, testing)
      if (!base || (await authorize(ports, db, base, meta, input, testing)).kind === "no") return null
      const value = await spec.show(db, { ...(await context(ports, db, base)), input })
      if (value == null || !meta.may.length) return value ?? null
      async function row(item: unknown) {
        if (!record(item) || !base) return item
        const may: Record<string, Hint> = {}
        for (const op of meta.may) {
          const row = { ...input, ...item }
          const keys = op.input.keys
          const args = keys ? Object.fromEntries(Object.entries(row).filter(([k]) => keys.includes(k))) : row
          const answer = await authorize(ports, db, base, op, args, testing)
          may[op.name] =
            answer.kind === "yes"
              ? "yes"
              : { no: answer.needs ?? label(op.needs), ...(answer.about ? { about: answer.about } : {}) }
        }
        return { ...item, may }
      }
      return Array.isArray(value) ? Promise.all(value.map(row)) : row(value)
    }
    return Object.freeze({ ...meta, kind: "view", inspect })
  }
  return view
}
