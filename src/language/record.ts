import type { Fields, Values } from "./fields.js"
import type { Actor } from "./role.js"

/** What a thing keeps. */
export type RecordOf<Name extends string = string, F extends Fields = Fields> = {
  readonly name: Name
  readonly fields: F
}
export type RowOf<R> =
  R extends RecordOf<string, infer F> ? { readonly id: string; readonly state: string } & Values<F> : never

export function record<const Name extends string, const F extends Fields>(
  name: Name,
  fields: F,
): RecordOf<Name, F> {
  return { name, fields }
}

type Context<Input> = { readonly input: Input; readonly actor: Actor; readonly now: number }
/** What a rule can look at: the thing by its own name, the input, who is asking and the time. */
export type Asking<R extends RecordOf, Input = unknown> = Context<Input> & {
  readonly [K in R["name"]]: RowOf<R>
}
/** What a rule can look at before the thing exists. */
export type AskingNew<Input = unknown> = Context<Input>
