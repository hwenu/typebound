import type { ErrorOf, Refusal } from "./error.js"
import type { EventOf } from "./event.js"
import type { Field, Fields, InputOf, Marked, Required, ValueOf } from "./fields.js"
import type { Asking, AskingNew, RecordOf } from "./types.js"
import type { Role } from "./role.js"

/** Where a field's new value comes from. "work" is the only one somebody writes code for. */
export type Source = "input" | "actor" | "now" | "work" | Fixed
export type Fixed<V = unknown> = { readonly fixed: V }

/** Always set the field to this value. */
export function fixed<const V>(value: V): Fixed<V> {
  return { fixed: value }
}

/** What happens when the same request is sent again after it succeeded. */
export type Replay = "answer" | "refuse"

type FromInput<F, K, I> = K extends keyof I ? (ValueOf<I[K]> extends ValueOf<F> ? "input" : never) : never
type From<F, K, I> =
  | "work"
  | Fixed<ValueOf<F>>
  | FromInput<F, K, I>
  | (F extends Field<unknown, infer M> ? ("person" extends M ? "actor" : "time" extends M ? "now" : never) : never)
export type Sets<F extends Fields, I extends Fields> = { readonly [K in keyof F]?: From<F[K], K, I> }
type Worked<S> = { [K in keyof S]: S[K] extends "work" ? K : never }[keyof S] & string

/** What TypeScript remembers about one operation. */
export type Terms = {
  record: RecordOf
  input: Fields
  errors: ErrorOf
  work: string
  sets: string
  shows: string
  event: string
  role: string
  creates: boolean
  replay: Replay
}
export type Operation<T extends Terms = Terms> = {
  readonly type: "operation"
  readonly record: T["record"]
  readonly creates: T["creates"]
  readonly replay: T["replay"]
  readonly does: string
  readonly who: readonly Role[]
  readonly input: T["input"]
  readonly refuse: readonly Refusal[]
  readonly sets: { readonly [field: string]: Source }
  readonly shows: readonly string[]
  readonly emits: EventOf
  readonly "~"?: T
}
export type TermsOf<O> = O extends { readonly "~"?: infer T extends Terms } ? T : never

type Many<T> = T | readonly T[]
type One<T> = T extends readonly (infer U)[] ? U : T
type RoleName<W> = One<W> extends Role<infer N> ? N : never
type RefusedAs<X> = One<X> extends infer R ? (R extends Refusal<never, infer E> ? E : never) : never

type Parts<
  R extends RecordOf,
  Who,
  I extends Fields,
  X extends readonly Refusal[],
  S extends string,
  E extends string,
  RP extends Replay = "answer",
> = {
  /** One sentence. Agents, the command line and the plan all show it. */
  readonly does: string
  readonly who: Who
  readonly input?: I
  readonly refuse?: X
  /** The fields a caller gets back, beside the id and the state. */
  readonly shows?: readonly S[]
  /** Send the same request again: return the first answer, or refuse with RequestRepeated. */
  readonly replay?: RP
  readonly emits: EventOf<E, R>
}

/** Something somebody can ask for. The state machine says when, this says who, what and why not. */
export function operation<
  const N extends string,
  const F extends Fields,
  const Who extends Many<Role<string, Marked<F, "person">>>,
  const E extends string,
  const I extends Fields = {},
  const X extends readonly Refusal<Asking<RecordOf<N, F>, InputOf<I>>>[] = [],
  const S extends Sets<F, I> = {},
  const P extends keyof F & string = never,
  const RP extends Replay = "answer",
>(
  record: RecordOf<N, F>,
  parts: Parts<RecordOf<N, F>, Who, I, X, P, E, RP> & { readonly sets?: S },
): Operation<{
  record: RecordOf<N, F>
  input: NoInfer<I>
  errors: RefusedAs<NoInfer<X>>
  work: Worked<NoInfer<S>>
  sets: keyof NoInfer<S> & string
  shows: NoInfer<P>
  event: E
  role: RoleName<Who>
  creates: false
  replay: RP
}>
export function operation(record: RecordOf, parts: Loose): Operation {
  return build(record, parts, false)
}

type Missing<F extends Fields, S> = { readonly [K in Exclude<Required<F>, keyof S>]: Source }

/** An operation that makes a new thing. It has to say where every field comes from. */
export function create<
  const N extends string,
  const F extends Fields,
  const Who extends Many<Role<string, never>>,
  const E extends string,
  const I extends Fields = {},
  const X extends readonly Refusal<AskingNew<InputOf<I>>>[] = [],
  const S extends Sets<F, I> = {},
  const P extends keyof F & string = never,
  const RP extends Replay = "answer",
>(
  record: RecordOf<N, F>,
  parts: Parts<RecordOf<N, F>, Who, I, X, P, E, RP> & { readonly sets: S & Missing<F, S> },
): Operation<{
  record: RecordOf<N, F>
  input: NoInfer<I>
  errors: RefusedAs<NoInfer<X>>
  work: Worked<NoInfer<S>>
  sets: keyof NoInfer<S> & string
  shows: NoInfer<P>
  event: E
  role: RoleName<Who>
  creates: true
  replay: RP
}>
export function create(record: RecordOf, parts: Loose): Operation {
  return build(record, parts, true)
}

type Loose = Parts<RecordOf, Many<Role>, Fields, readonly Refusal[], string, string, Replay> & {
  readonly sets?: { readonly [field: string]: Source }
}

function build(record: RecordOf, parts: Loose, creates: boolean): Operation {
  const { does, who, input = {}, refuse = [], sets = {}, shows = [], replay = "answer", emits } = parts
  return { type: "operation", record, creates, replay, does, who: many(who), input, refuse, sets, shows, emits }
}

export function many<T extends object>(given: Many<T>): readonly T[] {
  return isMany(given) ? given : [given]
}

function isMany<T extends object>(given: Many<T>): given is readonly T[] {
  return Array.isArray(given)
}
