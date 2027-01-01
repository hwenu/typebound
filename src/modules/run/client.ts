import type { App, Link } from "#modules/language/service.js"
import type { ClientInput, Fields, Marked, Required, Values } from "#modules/language/fields.js"
import type { TermsOf } from "#modules/language/operation.js"
import type { ReadTermsOf } from "#modules/language/read.js"
import type { RecordOf, RowOf } from "#modules/language/types.js"
import type { Layout } from "#modules/plan/types.js"
import type {
  Answer,
  BadInput,
  Broken,
  Declared,
  NotAllowed,
  NotFound,
  RequestRepeated,
  RequestReused,
  Tagged,
  Taken,
  WrongState,
} from "./types.js"

export type Options = {
  /** Send the same request twice and it only happens once. */
  readonly request?: string
}

type Flat<T> = { [K in keyof T]: T[K] } & {}
type FieldsOf<R> = R extends RecordOf<string, infer F> ? F : never
type Nothing = Readonly<Record<string, never>>
type Takes<I extends Fields, O> = [Required<I>] extends [never]
  ? [input?: [keyof I] extends [never] ? Nothing : ClientInput<I>, options?: O]
  : [input: ClientInput<I>, options?: O]
type MayBeBad<I> = [keyof I] extends [never] ? never : BadInput

// Follow "when this happens, do that" to collect the errors of everything an operation sets off.
type Next<Tag, W> = W extends readonly (infer L)[]
  ? L extends Link<infer T, infer Op>
    ? T extends Tag
      ? Op
      : never
    : never
  : never
type Deeper = [never, 0, 1, 2, 3, 4, 5, 6]
type Reachable<Op, W, Depth extends number> = [Depth] extends [never]
  ? never
  : Op extends unknown
    ? Op | Reachable<Next<TermsOf<Op>["event"], W>, W, Deeper[Depth]>
    : never
type SetOff<Op, W> = Reachable<Next<TermsOf<Op>["event"], W>, W, 6>

type OwnErrors<Op> = Op extends { readonly creates: infer New }
  ? | Declared<TermsOf<Op>["errors"]>
    | (New extends true ? never : NotFound | WrongState)
    | (TermsOf<Op>["sets"] & Marked<FieldsOf<TermsOf<Op>["record"]>, "unique"> extends never ? never : Taken)
  : never
type OperationErrors<Op, W> =
  | OwnErrors<Op>
  | OwnErrors<SetOff<Op, W>>
  | NotAllowed
  | RequestReused
  | (TermsOf<Op>["replay"] extends "refuse" ? RequestRepeated : never)
  | Broken
  | MayBeBad<TermsOf<Op>["input"]>

type Shown<R, P extends string> = Flat<Pick<RowOf<R>, ("id" | "state" | P) & keyof RowOf<R>>>
type OperationCall<Op, W, Extra extends Tagged> =
  TermsOf<Op> extends { record: infer R; input: infer I extends Fields; shows: infer P extends string }
    ? (
        ...given: Op extends { readonly creates: true } ? Takes<I, Options> : [id: string, ...Takes<I, Options>]
      ) => Promise<Answer<Shown<R, P> & { readonly repeat: boolean }, OperationErrors<Op, W> | Extra>>
    : never

type ReadCall<O, Extra extends Tagged> =
  ReadTermsOf<O> extends {
    record: infer R
    input: infer I extends Fields
    shows: infer P extends string
    gives: infer G extends Fields
    answer: infer How
  }
    ? How extends "one"
      ? (id: string) => Promise<Answer<Shown<R, P>, NotAllowed | NotFound | Broken | Extra>>
      : How extends "many"
        ? (
            ...given: Takes<I, never>
          ) => Promise<
            Answer<{ readonly found: readonly Shown<R, P>[] }, NotAllowed | Broken | MayBeBad<I> | Extra>
          >
        : (...given: Takes<I, never>) => Promise<Answer<Values<G>, NotAllowed | Broken | MayBeBad<I> | Extra>>
    : never

type Asked<O> = { readonly [K in keyof O as TermsOf<O[K]>["role"] extends "system" ? never : K]: O[K] }
type Calls<P, W, Extra extends Tagged> = P extends {
  readonly operations: infer O
  readonly reads: infer R
}
  ? { readonly [K in keyof Asked<O>]: OperationCall<O[K & keyof O], W, Extra> } & {
      readonly [K in keyof R]: ReadCall<R[K], Extra>
    }
  : never

type Things<A, Extra extends Tagged> =
  A extends App<infer T, infer W>
    ? { readonly [K in keyof T]: Calls<T[K] extends { readonly about: infer P } ? P : never, W, Extra> }
    : never

/** Everything one person can ask an app for. The same shape in your process and over the network. */
export type Client<A, Extra extends Tagged = never> = Things<A, Extra> & {
  /** Ask the same question without doing it: "could I do this now, and if not, why?" */
  readonly could: Things<A, Extra>
}

type Sent = { name: string; id: string | null; input: unknown; request: string | null; could: boolean }
type Send = (sent: Sent) => Promise<Answer>
type Named = { [thing: string]: { [part: string]: (...given: unknown[]) => Promise<Answer> } }

/** Build the calls from the plan. TypeScript knows their exact shape from Client. */
export function callsFor({ things }: Layout, send: Send): object {
  function calls(could: boolean): Named {
    const named: Named = {}
    for (const [thing, { operations, reads }] of things) {
      const parts: Named[string] = {}
      for (const [move, { creates }] of Object.entries(operations))
        parts[move] = call(`${thing}.${move}`, creates, could)
      for (const [key, { answer }] of Object.entries(reads))
        parts[key] = call(`${thing}.${key}`, answer !== "one", could)
      named[thing] = parts
    }
    return named
  }

  function call(name: string, inputFirst: boolean, could: boolean) {
    return (...given: unknown[]) => {
      const [id, input, options] = inputFirst ? [null, ...given] : given
      const request: unknown = Reflect.get(Object(options), "request")
      return send({
        name,
        id: typeof id === "string" ? id : null,
        input: input ?? {},
        request: typeof request === "string" ? request : null,
        could,
      })
    }
  }

  return { ...calls(false), could: calls(true) }
}
