import type { Group } from "#modules/run/types.js"

/** One record of one attempt, with everything about it. Refused attempts get one too. */
export type WideEvent = {
  readonly at: number
  readonly ms: number
  readonly app: string
  readonly kind: "operation" | "read" | "outside" | "deadline"
  /** What was attempted, such as run.approve. */
  readonly name: string
  readonly thing: string
  readonly id: string | null
  readonly from: string | null
  readonly to: string | null
  readonly who: string
  readonly roles: readonly string[]
  readonly scope: string | null
  readonly request: string | null
  /** "done", the error's tag, or how an outside call ended. */
  readonly outcome: string
  readonly group: "done" | Group
  /** Extra detail that callers aren't told, such as "not theirs". */
  readonly because: string | null
  /** Which operation said no, when it wasn't the one asked for. */
  readonly in: string | null
  readonly event: string | null
  /** Everything it set off in the same save. */
  readonly then: readonly string[]
  /** The same request came in again and got its first answer. Nothing happened twice. */
  readonly repeat: boolean
  /** Somebody asked "could I?". Nothing was saved. */
  readonly could: boolean
  readonly tries: number
  /** Only the fields the plan marked as logged. */
  readonly logged: Readonly<Record<string, unknown>>
  readonly trace: string
  readonly span: string
  readonly parent: string | null
}

/** One timed piece of a trace. */
export type Span = {
  readonly trace: string
  readonly span: string
  readonly parent: string | null
  readonly name: string
  readonly kind: "server" | "internal" | "client"
  readonly at: number
  readonly ms: number
  /** A refusal is the app working, so it is ok. Only a bug is an error. */
  readonly status: "ok" | "error"
  readonly outcome: string
  /** A bug's kind and place. Never its message, which could hold somebody's data. */
  readonly bug?: { readonly type: string; readonly where: string }
}

/** Somewhere to send signals. If one breaks, the operation still works. */
export type Sink = {
  readonly event?: (event: WideEvent) => unknown
  readonly span?: (span: Span) => unknown
}
