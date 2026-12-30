import type { Told, ErrorOf } from "../language/error.js"
import type { Problem } from "../language/fields.js"

/**
 * The errors nobody has to declare, because the library works them out.
 * `in` names the operation that said no, when it wasn't the one you asked for.
 */
export type NotAllowed = { readonly tag: "NotAllowed"; readonly needs: readonly string[]; readonly in?: string }
export type NotFound = {
  readonly tag: "NotFound"
  readonly thing: string
  readonly id: string
  readonly in?: string
}
export type WrongState = {
  readonly tag: "WrongState"
  readonly state: string
  /** The moves this state does allow. */
  readonly allows: readonly string[]
  readonly in?: string
}
export type BadInput = { readonly tag: "BadInput"; readonly problems: readonly Problem[]; readonly in?: string }
/** The same request was already used for something else. */
export type RequestReused = { readonly tag: "RequestReused"; readonly in?: string }
export type Taken = { readonly tag: "Taken"; readonly field: string; readonly in?: string }
/** A bug. Nothing was saved. The trace finds it in your telemetry. */
export type Broken = { readonly tag: "Broken"; readonly trace: string; readonly in?: string }

export type Tagged = { readonly tag: string; readonly in?: string }
/** An error whose details TypeScript doesn't know yet, as it travels between processes. */
export type AnyError = Tagged & Readonly<Record<string, unknown>>
export type Answer<Done = Readonly<Record<string, unknown>>, Error extends Tagged = AnyError> =
  ({ readonly ok: true } & Done) | { readonly ok: false; readonly error: Error }

/** Which group an error belongs to decides what a caller should do with it. */
export type Group = "business" | "now" | "input" | "outside" | "bug"
const groups: { readonly [tag: string]: Group } = {
  NotAllowed: "now",
  NotFound: "now",
  WrongState: "now",
  Taken: "now",
  BadInput: "input",
  RequestReused: "input",
  NoAnswer: "outside",
  Broken: "bug",
}
export const libraryErrors: readonly string[] = Object.keys(groups)

export function groupOf(tag: string): Group {
  return groups[tag] ?? "business"
}

type Failed<A> = Extract<A, { readonly ok: false }> extends { readonly error: infer E extends Tagged } ? E : never
type Handlers<A> = {
  readonly ok: (done: Extract<A, { readonly ok: true }>) => unknown
} & { readonly [T in Failed<A>["tag"]]: (error: Extract<Failed<A>, { readonly tag: T }>) => unknown }
type Results<H> = { [K in keyof H]: H[K] extends (...given: never[]) => infer R ? R : never }[keyof H]

type NoOthers<H, A> = { readonly [K in Exclude<keyof H, keyof Handlers<A>>]: { "this can't happen": never } }

/** Handle every way it can end. Leaving one out doesn't compile, and nor does one that can't happen. */
export function match<A extends Answer<unknown, Tagged>, H extends Handlers<A>>(
  answer: A,
  handlers: H & NoOthers<H, A>,
): Results<H>
export function match(
  answer: Answer,
  handlers: Record<string, ((given: unknown) => unknown) | undefined>,
): unknown {
  const handler = answer.ok ? handlers["ok"] : handlers[answer.error.tag]
  return handler?.(answer.ok ? answer : answer.error)
}

export type Declared<E> = E extends ErrorOf ? Told<E> : never
