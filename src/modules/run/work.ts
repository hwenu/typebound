import type { App } from "#modules/language/service.js"
import type { Fields, InputOf, Values } from "#modules/language/fields.js"
import type { Operation, TermsOf } from "#modules/language/operation.js"
import type { Outside, OutsideTermsOf } from "#modules/language/outside.js"
import type { Read, ReadTermsOf } from "#modules/language/read.js"
import type { Asking, AskingNew, RecordOf, RowOf } from "#modules/language/types.js"

/** What an outside call can end in. */
export type Ending<G = Readonly<Record<string, unknown>>> =
  | { readonly ending: "worked"; readonly gives: G }
  | { readonly ending: "refused"; readonly why: string }
  | { readonly ending: "noAnswer" }

export function worked(): Ending<{}>
export function worked<const G extends Readonly<Record<string, unknown>>>(gives: G): Ending<G>
export function worked(gives = {}): Ending {
  return { ending: "worked", gives }
}
/** The outside world said no, for sure. */
export function refused(why: string): Ending<never> {
  return { ending: "refused", why }
}
/** You can't tell what happened. */
export function noAnswer(): Ending<never> {
  return { ending: "noAnswer" }
}

export type OutsideCall<Sent = Readonly<Record<string, unknown>>> = {
  /** What the plan lets the outside world see. */
  readonly sends: Sent & { readonly id: string }
  /** The same for every try, so a service can ignore a repeat. */
  readonly key: string
  /** Aborts when time is up. */
  readonly signal: AbortSignal
  /** Pass this on as the `traceparent` header and their work joins your trace. */
  readonly traceparent: string
}

type FieldsOf<R> = R extends RecordOf<string, infer F> ? F : never
type Made<F extends Fields, W extends string> = { readonly [K in W & keyof F]: Values<F>[K] } & {
  readonly [K in Exclude<keyof F, W> | "id" | "state"]?: never
}
type OperationWork<O> =
  TermsOf<O> extends {
    record: infer R extends RecordOf
    input: infer I extends Fields
    work: infer W extends string
  }
    ? O extends { readonly creates: true }
      ? (asked: AskingNew<InputOf<I>>) => Made<FieldsOf<R>, W>
      : (asked: Asking<R, InputOf<I>>) => Made<FieldsOf<R>, W>
    : never

type Try<S, G> = (call: OutsideCall<S>) => Promise<Ending<G>>
type OutsideWork<O> =
  OutsideTermsOf<O> extends {
    record: infer R
    sends: infer S extends string
    gives: infer G extends Fields
    unsure: infer U
  }
    ? U extends "look"
      ? { readonly send: Try<Pick<RowOf<R>, S & keyof RowOf<R>>, Values<G>>; readonly look: Try<{}, Values<G>> }
      : { readonly send: Try<Pick<RowOf<R>, S & keyof RowOf<R>>, Values<G>> }
    : never

export type Finder = {
  readonly get: <R extends RecordOf>(record: R, id: string) => Promise<RowOf<R> | null>
  readonly find: <R extends RecordOf>(
    record: R,
    where?: { readonly [K in keyof RowOf<R>]?: RowOf<R>[K] },
  ) => Promise<readonly RowOf<R>[]>
}
type ReadWork<O> =
  ReadTermsOf<O> extends { input: infer I extends Fields; gives: infer G extends Fields }
    ? (asked: AskingNew<InputOf<I>> & Finder) => Promise<Values<G>>
    : never

/** The code one part of the plan still needs, typed from that part. */
export type Work<O> = O extends { readonly type: "operation" }
  ? OperationWork<O>
  : O extends { readonly type: "outside" }
    ? OutsideWork<O>
    : O extends { readonly type: "read" }
      ? ReadWork<O>
      : never

type Needs<O> = O extends Outside
  ? true
  : O extends Read
    ? O extends { readonly answer: "worked out" }
      ? true
      : false
    : O extends Operation
      ? [TermsOf<O>["work"]] extends [never]
        ? false
        : true
      : false
type Only<T> = { readonly [K in keyof T as Needs<T[K]> extends true ? K : never]: Work<T[K]> }
type PartsOf<T> = T extends { readonly about: { operations: infer O; outside: infer C; reads: infer R } }
  ? Only<O & C & R>
  : never
type Gaps<T> = { readonly [K in keyof T as [keyof PartsOf<T[K]>] extends [never] ? never : K]: PartsOf<T[K]> }

/** Every piece of code the whole plan still needs, and nothing it doesn't. */
export type WorkFor<A> = A extends App<infer T> ? Gaps<T> : never
