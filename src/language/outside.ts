import type { EventOf } from "./event.js"
import type { Fields, InputOf } from "./fields.js"
import type { Operation, TermsOf } from "./operation.js"
import type { RecordOf } from "./record.js"

export type OutsideTerms = { record: RecordOf; sends: string; gives: Fields; unsure: Unsure }
export type Unsure = "look" | "send again"
export type Outside<T extends OutsideTerms = OutsideTerms> = {
  readonly type: "outside"
  readonly record: T["record"]
  readonly does: string
  readonly after: EventOf
  readonly sends: readonly string[]
  readonly gives: T["gives"]
  readonly within: number
  readonly ifUnsure: T["unsure"]
  readonly worked: Operation
  readonly refused: Operation
  readonly noAnswer: Operation
  readonly "~"?: T
}
export type OutsideTermsOf<O> = O extends { readonly "~"?: infer T extends OutsideTerms } ? T : never

type Takes<Op, Given> =
  Given extends InputOf<TermsOf<Op>["input"]> ? unknown : { "needs input this call can't give": never }
type Lands<N extends string, Given, Op> = Op & AnyOf<N> & Takes<Op, Given>
type AnyOf<N extends string> = {
  readonly type: "operation"
  readonly record: RecordOf<N>
  readonly creates: false
}

/**
 * Work beyond the database: a sandbox, a model, a bank. It starts after an event and
 * always ends in one of three moves. There is no fourth ending to forget.
 */
export function outside<
  const N extends string,
  const F extends Fields,
  const Worked,
  const Refused,
  const NoAnswer,
  const U extends Unsure,
  const S extends keyof F & string = never,
  const G extends Fields = {},
>(
  record: RecordOf<N, F>,
  parts: {
    readonly does: string
    readonly after: EventOf<string, RecordOf<N, F>>
    /** The fields the outside world gets to see. */
    readonly sends?: readonly S[]
    /** What it gives back when it worked. */
    readonly gives?: G
    /** How long before the answer counts as lost. */
    readonly within: number
    /**
     * What to do when an answer goes missing. "look" asks what happened and never sends twice.
     * "send again" is only for a service that ignores a key it has already seen.
     */
    readonly ifUnsure: U
    readonly worked: Lands<N, InputOf<G>, Worked>
    readonly refused: Lands<N, { readonly why: string }, Refused>
    readonly noAnswer: Lands<N, {}, NoAnswer>
  },
): Outside<{ record: RecordOf<N, F>; sends: NoInfer<S>; gives: NoInfer<G>; unsure: U }>
export function outside(
  record: RecordOf,
  parts: Pick<Outside, "does" | "after" | "within" | "ifUnsure" | "worked" | "refused" | "noAnswer"> & {
    readonly sends?: readonly string[]
    readonly gives?: Fields
  },
): Outside {
  return { type: "outside", record, ...parts, sends: parts.sends ?? [], gives: parts.gives ?? {} }
}
