import type { App, Link } from "#modules/language/service.js"
import type { Operation } from "#modules/language/operation.js"
import type { Outside } from "#modules/language/outside.js"
import type { Read } from "#modules/language/read.js"
import type { Parts } from "#modules/language/thing.js"

/** One operation, with everything the rest of the plan says about it. */
export type Step = {
  readonly name: string
  readonly thing: string
  readonly move: string
  readonly operation: Operation
  /** Each state it can be made from, and where that leads. */
  readonly arrows: ReadonlyMap<string, string>
  readonly then: Next[]
  /** What sets it off, when it isn't a person. */
  readonly causes: string[]
}
export type Next = { readonly step: Step; readonly link: Link; readonly field: string | null }
export type Call = {
  readonly name: string
  readonly thing: string
  readonly outside: Outside
  readonly worked: Step
  readonly refused: Step
  readonly noAnswer: Step
}
export type Reading = { readonly name: string; readonly thing: string; readonly read: Read }
export type Timeout = {
  readonly thing: string
  readonly state: string
  readonly after: number
  readonly step: Step
}
export type Layout = {
  readonly app: App
  readonly things: ReadonlyMap<string, Parts>
  readonly steps: ReadonlyMap<string, Step>
  readonly reads: ReadonlyMap<string, Reading>
  readonly calls: ReadonlyMap<string, Call>
  readonly timeouts: readonly Timeout[]
  /** Anything that stops the plan making sense. An app with problems won't start. */
  readonly mistakes: readonly string[]
}
