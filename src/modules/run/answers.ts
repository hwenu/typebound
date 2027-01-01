import type { Answer, Group, Tagged } from "./types.js"

const groups: { readonly [tag: string]: Group } = {
  NotAllowed: "now",
  NotFound: "now",
  WrongState: "now",
  Taken: "now",
  BadInput: "input",
  RequestReused: "input",
  RequestRepeated: "now",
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
