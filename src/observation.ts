import type { TypeboundError } from "./schema.js"

type Handles = { readonly trace?: string; readonly intent?: string; readonly execution?: string }
export type Observer = (observation: Observation) => void
export type Diagnostics<C> = {
  observe?: Observer | undefined
  /** Trusted host handles only. Never derive these from arbitrary input. */
  correlate?: (context: C) => Handles
  timer?: () => number
}
export type Envelope = Handles & {
  readonly version: 1
  readonly sequence: number
  readonly revision: string | null
  readonly durationMs?: number
}

export type Failure = { outcome: "threw"; error: TypeboundError["code"] | "unknown" }
export type Stage =
  | "entry"
  | "input"
  | "identity"
  | "request"
  | "history"
  | "policy"
  | "context"
  | "reads"
  | "rule"
  | "plan"
  | "guard"
  | "write"
  | "enqueue"
  | "schedule"
  | "receipt"
  | "file"
  | "reaction"
  | "record"
  | "result"
  | "show"
  | "hints"

type Base = {
  module: string | null
  name: string | null
  needs: string | null
  stage: Stage
  identity: "skipped" | "anonymous" | "authenticated" | "missing" | "system" | "error"
  policy: "skipped" | "allowed" | "denied" | "error"
}
export type ViewRecord = Readonly<
  Base & { kind: "view" } & ({ outcome: "shown" | "missing" | "signedOut" | "denied" } | Failure)
>

type Counts = { name: string; attempted: number; completed: number; failed: number }
type Listener = { readonly module: string; readonly index: number }
export type StepCounts = Counts &
  (
    | { kind: "rule"; matched: number }
    | ({ kind: "guard"; matched: number } & Listener)
    | ({ kind: "reaction" } & Listener)
    | { kind: "write" | "job" | "event"; via?: Listener }
  )
export type Link = { readonly name: string; readonly job: string | null }
type Activity = {
  steps: readonly Readonly<StepCounts>[]
  links: readonly Link[]
  truncated: number
}
type Empty = { steps: readonly []; links: readonly []; truncated: 0 }
type History = "disabled" | "unchecked" | "miss" | "stored" | "replay" | "conflict"
type Refusal = { outcome: "refused"; reason: string }
export type Decision =
  | ({ outcome: "done"; history: "stored" | "disabled" } & Activity)
  | ({ outcome: "already"; history: "replay"; policy: "skipped" } & Empty)
  | ({ outcome: "otherTerms"; history: "conflict"; policy: "skipped" } & Empty)
  | ({ outcome: "denied" | "signedOut"; history: "disabled" | "unchecked" | "miss" } & Empty)
  | (Refusal & { source: "replay"; history: "replay"; counted: true; policy: "skipped" } & Empty)
  | (Refusal & { source: "rule"; history: "stored" | "disabled"; counted: true } & Activity)
  | (Refusal & { source: "guard" | "rule"; history: "miss" | "disabled"; counted: false } & Activity)
  | (Failure & { history: History } & Activity)
export type ActionRecord = Readonly<Base & { kind: "action" | "system" } & Decision>

type Report = "done" | "already" | "stale" | "rejected" | "failed" | "skipped"
type Delivered = { carrier: "retry" | "done"; report: "done" | "already" }
type DeliveryRecord = Readonly<
  {
    kind: "delivery"
    name: string | null
    job: string | null
    attempt: number
  } & (
    | (Delivered & { stage: "report" | "schedule"; outcome: "waiting"; carrier: "retry"; waitMs: number })
    | (Delivered & { stage: "report"; outcome: "sent"; carrier: "done"; waitMs: null })
    | (Delivered & { stage: "report"; outcome: "gaveUp"; carrier: "retry"; waitMs: null })
    | { stage: "report"; outcome: "stale"; carrier: "retry" | "done"; report: "stale"; waitMs: null }
    | { stage: "report"; outcome: "rejected"; carrier: "retry" | "done"; report: "rejected"; waitMs: null }
    | (Failure & {
        stage: "carrier" | "report" | "schedule"
        carrier: "done" | "retry" | "failed"
        report: Report
        waitMs: number | null
      })
  )
>
type WakeRecord = Readonly<
  {
    kind: "wake"
    name: null
    job: string | null
    stage: "clock" | "claim" | "lookup" | "schedule"
  } & ({ outcome: "skipped" | "early" | "gaveUp" } | Failure)
>

export type Observation = Envelope & (ActionRecord | ViewRecord | DeliveryRecord | WakeRecord)
