import type { Told, ErrorOf } from "#modules/language/error.js"
import type { Problem } from "#modules/language/fields.js"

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
/** The same request already succeeded, and this operation refuses to replay it as success. */
export type RequestRepeated = { readonly tag: "RequestRepeated"; readonly id: string; readonly in?: string }
export type Taken = { readonly tag: "Taken"; readonly field: string; readonly in?: string }
/** A bug. Nothing was saved. The trace finds it in your telemetry. */
export type Broken = { readonly tag: "Broken"; readonly trace: string; readonly in?: string }

export type Tagged = { readonly tag: string; readonly in?: string }
/** An error whose details TypeScript doesn't know yet, as it travels between processes. */
export type AnyError = Tagged & Readonly<Record<string, unknown>>
export type Answer<Done = Readonly<Record<string, unknown>>, Error extends Tagged = AnyError> =
  | ({ readonly ok: true } & Done)
  | { readonly ok: false; readonly error: Error }

/** Which group an error belongs to decides what a caller should do with it. */
export type Group = "business" | "now" | "input" | "outside" | "bug"
export type Declared<E> = E extends ErrorOf ? Told<E> : never
