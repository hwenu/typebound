import type { Fields } from "./fields.js"
import type { Arrows, MoveOf, NewMoveOf, StateOf } from "./machine.js"
import type { Operation } from "./operation.js"
import type { Outside } from "./outside.js"
import type { Read } from "./read.js"
import type { RecordOf } from "./record.js"

type Named<T> = { readonly [name: string]: T }
type Timeouts = { readonly [state: string]: readonly [after: number, move: Operation] | undefined }

export type Parts = {
  readonly record: RecordOf
  readonly states: Arrows
  readonly operations: Named<Operation>
  readonly reads: Named<Read>
  readonly outside: Named<Outside>
  readonly timeouts: Timeouts
  readonly undecided: readonly string[]
}
/** Everything a thing can do, by name, plus `about`: how it was put together. */
export type Thing<P extends Parts = Parts> = P["operations"] & P["reads"] & { readonly about: P }

type On<N extends string, Creates extends boolean> = {
  readonly type: "operation"
  readonly record: RecordOf<N>
  readonly creates: Creates
}
type OneForEachMove<N extends string, A> = {
  readonly [M in MoveOf<A>]: On<N, M extends NewMoveOf<A> ? true : false> & Operation
}
type NoOthers<O, A> = { readonly [K in Exclude<keyof O, MoveOf<A>>]: { "no state has this move": never } }

/** Put one thing together. This is the file you read to know everything it can do. */
export function thing<
  const N extends string,
  const F extends Fields,
  const A extends Arrows,
  const O extends OneForEachMove<N, A>,
  const R extends Named<Read & { readonly record: RecordOf<N> }> = {},
  const C extends Named<Outside & { readonly record: RecordOf<N> }> = {},
>(
  record: RecordOf<N, F>,
  parts: {
    readonly states: A
    readonly operations: O & NoOthers<O, A>
    readonly reads?: R
    readonly outside?: C
    /** How long a thing can stay in a state, and the move it makes when time is up. */
    readonly timeouts?: { readonly [S in StateOf<A>]?: readonly [after: number, move: O[keyof O]] }
    /** Questions nobody has answered yet. The app won't start until this is empty. */
    readonly undecided?: readonly string[]
  },
): Thing<{
  record: RecordOf<N, F>
  states: A
  operations: O
  reads: NoInfer<R>
  outside: NoInfer<C>
  timeouts: Timeouts
  undecided: readonly string[]
}>
export function thing(record: RecordOf, parts: Loose): { readonly about: Parts } {
  const { states, operations, reads = {}, outside = {}, timeouts = {}, undecided = [] } = parts
  const about = { record, states, operations, reads, outside, timeouts, undecided }
  return { ...operations, ...reads, about }
}

type Loose = Pick<Parts, "states" | "operations"> & Partial<Omit<Parts, "record">>
