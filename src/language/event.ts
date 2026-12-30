import type { Fields } from "./fields.js"
import type { RecordOf } from "./record.js"

/** A fact that is now true. It carries the thing's own id and the fields you name. */
export type EventOf<
  Tag extends string = string,
  R extends RecordOf = RecordOf,
  Carried extends string = string,
> = {
  readonly tag: Tag
  readonly record: R
  readonly carries: readonly Carried[]
}

export function event<
  const Tag extends string,
  const N extends string,
  const F extends Fields,
  const C extends readonly (keyof F & string)[] = [],
>(tag: Tag, record: RecordOf<N, F>, carries?: C): EventOf<Tag, RecordOf<N, F>, C[number]>
export function event(tag: string, record: RecordOf, carries: readonly string[] = []): EventOf {
  return { tag, record, carries }
}
