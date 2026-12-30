import type { Field, Fields, Marked, ValueOf } from "./fields.js"
import { many, type Fixed } from "./operation.js"
import type { RecordOf } from "./record.js"
import type { Role } from "./role.js"

/** Where the value to look for comes from. */
export type Wanted = "input" | "actor" | Fixed
export type Look = { readonly [field: string]: Wanted } & { readonly state?: string | readonly string[] | Fixed }

export type ReadTerms = {
  record: RecordOf
  input: Fields
  shows: string
  gives: Fields
  answer: "one" | "many" | "worked out"
  role: string
}
export type Read<T extends ReadTerms = ReadTerms> = {
  readonly type: "read"
  readonly record: T["record"]
  readonly does: string
  readonly who: readonly Role[]
  readonly input: T["input"]
  readonly answer: T["answer"]
  readonly where: { readonly [field: string]: unknown }
  readonly shows: readonly string[]
  readonly gives: T["gives"]
  readonly "~"?: T
}
export type ReadTermsOf<O> = O extends { readonly "~"?: infer T extends ReadTerms } ? T : never

type Where<F extends Fields, I extends Fields> = {
  readonly [K in keyof F]?:
    | Fixed<ValueOf<F[K]>>
    | (K extends keyof I ? "input" : never)
    | (F[K] extends Field<unknown, infer M> ? ("person" extends M ? "actor" : never) : never)
} & { readonly state?: string | readonly string[] }

type Many<T> = T | readonly T[]
type RoleName<W> = (W extends readonly (infer U)[] ? U : W) extends Role<infer N> ? N : never
type Asked<Who, I> = { readonly does: string; readonly who: Who; readonly input?: I }

/** Look without changing anything. One thing by its id. */
export function read<
  const N extends string,
  const F extends Fields,
  const Who extends Many<Role<string, Marked<F, "person">>>,
  const P extends keyof F & string,
>(
  record: RecordOf<N, F>,
  parts: Asked<Who, never> & { readonly shows: readonly P[] },
): Read<{ record: RecordOf<N, F>; input: {}; shows: P; gives: {}; answer: "one"; role: RoleName<Who> }>
/** Every thing that matches, newest first. */
export function read<
  const N extends string,
  const F extends Fields,
  const Who extends Many<Role<string, never>>,
  const P extends keyof F & string,
  const I extends Fields = {},
>(
  record: RecordOf<N, F>,
  parts: Asked<Who, I> & { readonly where: Where<F, I>; readonly shows: readonly P[] },
): Read<{ record: RecordOf<N, F>; input: NoInfer<I>; shows: P; gives: {}; answer: "many"; role: RoleName<Who> }>
/** An answer that code works out, such as a total. The plan says exactly what comes back. */
export function read<
  const N extends string,
  const F extends Fields,
  const Who extends Many<Role<string, never>>,
  const G extends Fields,
  const I extends Fields = {},
>(
  record: RecordOf<N, F>,
  parts: Asked<Who, I> & { readonly gives: G },
): Read<{
  record: RecordOf<N, F>
  input: NoInfer<I>
  shows: never
  gives: G
  answer: "worked out"
  role: RoleName<Who>
}>
export function read(
  record: RecordOf,
  parts: Asked<Many<Role>, Fields> & {
    readonly where?: { readonly [field: string]: unknown }
    readonly shows?: readonly string[]
    readonly gives?: Fields
  },
): Read {
  const { does, who, input = {}, where, shows = [], gives } = parts
  const answer = gives ? "worked out" : where ? "many" : "one"
  return {
    type: "read",
    record,
    does,
    who: many(who),
    input,
    answer,
    where: where ?? {},
    shows,
    gives: gives ?? {},
  }
}
