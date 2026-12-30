import type { Fields, Values } from "./fields.js"

/** A named "no", with its details. */
export type ErrorOf<Tag extends string = string, F extends Fields = Fields> = {
  readonly tag: Tag
  readonly fields: F
}
/** An error joined to the rule that decides when it applies. */
export type Refusal<Asked = never, E extends ErrorOf = ErrorOf> = {
  readonly error: E
  readonly rule: (asked: Asked) => false | Readonly<Record<string, unknown>>
}
export type ErrorMaker<Tag extends string, F extends Fields> = ErrorOf<Tag, F> & {
  /** Refuse when the rule returns the details. Carry on when it returns false. */
  readonly when: <Asked>(rule: (asked: Asked) => false | Values<F>) => Refusal<Asked, ErrorOf<Tag, F>>
}

export function error<const Tag extends string, const F extends Fields = {}>(
  tag: Tag,
  fields?: F,
): ErrorMaker<Tag, F>
export function error(tag: string, fields: Fields = {}): ErrorMaker<string, Fields> {
  const described = { tag, fields }
  return { ...described, when: (rule) => ({ error: described, rule }) }
}

/** The error as a caller receives it. */
export type Told<E> =
  E extends ErrorOf<infer Tag, infer F> ? { readonly tag: Tag; readonly in?: string } & Values<F> : never
