import type { EventOf } from "./event.js"
import type { Fields, InputOf, Marked, Required, Values } from "./fields.js"
import type { Operation, TermsOf } from "./operation.js"
import type { RecordOf } from "./types.js"
import type { Parts, Thing } from "./thing.js"

export type Things = { readonly [name: string]: { readonly about: Parts } }
/** "When this happens, do that", in the same save. */
export type Link<Tag extends string = string, Op = Operation> = {
  readonly event: EventOf<Tag>
  readonly then: Op
  readonly each: boolean
  readonly by: string | null
}
export type App<T extends Things = Things, W extends readonly Link[] = readonly Link[]> = {
  readonly name: string
  readonly things: T
  readonly when: W
  readonly undecided: readonly string[]
}

type AnyOperation = { readonly type: "operation"; readonly record: RecordOf; readonly creates: boolean }
/** What an event tells the next operation: its own thing's id, and the fields it carries. */
type Payload<R, C extends string> =
  R extends RecordOf<infer N, infer F extends Fields>
    ? { readonly [K in N]: string } & Values<Pick<F, C & keyof F>>
    : never
type FieldsOf<R> = R extends RecordOf<string, infer F> ? F : never
type NameOf<R> = R extends RecordOf<infer N> ? N : never

type InputFrom<Op, R, C extends string> = [Exclude<Required<TermsOf<Op>["input"]>, keyof Payload<R, C>>] extends [
  never,
]
  ? Pick<Payload<R, C>, keyof Payload<R, C> & keyof TermsOf<Op>["input"]> extends Partial<
      InputOf<TermsOf<Op>["input"]>
    >
    ? unknown
    : { "the event carries a different kind of value": never }
  : { "the event has to carry": Exclude<Required<TermsOf<Op>["input"]>, keyof Payload<R, C>> }

type PointsAt<Op, R, C extends string> = Op extends { readonly creates: true }
  ? unknown
  : NameOf<R> extends NameOf<TermsOf<Op>["record"]>
    ? unknown
    : [Marked<FieldsOf<R>, `id:${NameOf<TermsOf<Op>["record"]>}`> & C] extends [never]
      ? { "the event has to carry the id of": NameOf<TermsOf<Op>["record"]> }
      : unknown

/** When an event happens, do an operation on the thing it points at. Both are saved, or neither. */
export function on<
  const Tag extends string,
  const R extends RecordOf,
  const C extends string,
  const Op extends AnyOperation,
>(
  event: EventOf<Tag, R, C>,
  then: Op & PointsAt<Op, R, C> & InputFrom<Op, R, C>,
  options?: { readonly by?: C },
): Link<Tag, Op>
export function on(event: EventOf, then: Operation, options?: { readonly by?: string }): Link {
  return { event, then, each: false, by: options?.by ?? null }
}

type BelongsTo<Op, R> = [Marked<FieldsOf<TermsOf<Op>["record"]>, `id:${NameOf<R>}`>] extends [never]
  ? { "this thing has to keep the id of": NameOf<R> }
  : unknown

/** When an event happens, do an operation on every thing that belongs to it and can make the move. */
export function onEach<
  const Tag extends string,
  const R extends RecordOf,
  const C extends string,
  const Op extends AnyOperation & { readonly creates: false },
>(
  event: EventOf<Tag, R, C>,
  then: Op & BelongsTo<Op, R> & InputFrom<Op, R, C>,
  options?: { readonly by?: keyof FieldsOf<TermsOf<Op>["record"]> & string },
): Link<Tag, Op>
export function onEach(event: EventOf, then: Operation, options?: { readonly by?: string }): Link {
  return { event, then, each: true, by: options?.by ?? null }
}

type KeyedByName<T> = {
  readonly [K in keyof T]: K extends string ? { readonly about: { readonly record: RecordOf<K> } } : never
}

/** The whole app on one page: its things, and how one leads to another. */
export function app<const T extends Things, const W extends readonly Link[] = []>(parts: {
  readonly name: string
  readonly things: T & KeyedByName<T>
  readonly when?: W
  readonly undecided?: readonly string[]
}): App<T, NoInfer<W>>
export function app(parts: Pick<App, "name" | "things"> & Partial<Pick<App, "when" | "undecided">>): App {
  const { name, things, when = [], undecided = [] } = parts
  return { name, things, when, undecided }
}

export type { Thing }

export function record<const Name extends string, const F extends Fields>(
  name: Name,
  fields: F,
): RecordOf<Name, F> {
  return { name, fields }
}
