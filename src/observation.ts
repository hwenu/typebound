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

export type Candidate = Envelope & (ActionRecord | ViewRecord | DeliveryRecord | WakeRecord)
type Person = "authenticated" | "anonymous"
type Completed =
  | { outcome: "shown"; stage: "show" | "hints" }
  | { outcome: "missing"; stage: "show" }
  | { outcome: "done" | "already"; stage: "result" }
  | { outcome: "otherTerms"; stage: "history" }
  | { outcome: "refused"; source: "replay"; stage: "history" }
  | { outcome: "refused"; source: "guard"; stage: "guard"; links: readonly [] }
  | { outcome: "refused"; source: "rule"; counted: false; stage: "rule"; links: readonly [] }
  | { outcome: "refused"; source: "rule"; counted: true; stage: "record" | "write" | "enqueue" | "schedule" }
type Access =
  | { kind: "wake" | "delivery" }
  | (Failure & ({ kind: "action" } | { kind: "system" } | { kind: "view" }))
  | { kind: "action" | "view"; outcome: "signedOut"; stage: "identity"; identity: "missing"; policy: "skipped" }
  | { kind: "action" | "view"; outcome: "denied"; stage: "policy"; identity: Person; policy: "denied" }
  | { kind: "system"; outcome: "denied"; stage: "identity"; identity: "authenticated"; policy: "skipped" }
  | (Completed & { kind: "system"; identity: "system"; policy: "skipped" })
  | (Completed & { kind: "action" | "view"; identity: Person; policy: "allowed" | "skipped" })

export type Observation = Candidate & Readonly<Access>

function reached(row: ActionRecord | ViewRecord) {
  switch (row.outcome) {
    case "threw":
      return true
    case "signedOut":
      return row.stage === "identity"
    case "denied":
      return row.stage === (row.kind === "system" ? "identity" : "policy")
    case "shown":
      return row.stage === "show" || row.stage === "hints"
    case "missing":
      return row.stage === "show"
    case "done":
    case "already":
      return row.stage === "result"
    case "otherTerms":
      return row.stage === "history"
    case "refused":
      if (row.source === "replay") return row.stage === "history"
      if (!row.counted) return row.stage === row.source && Array.isArray(row.links) && !row.links.length
      return row.history === "stored"
        ? row.stage === "record"
        : ["write", "enqueue", "schedule"].includes(row.stage)
  }
}

// The same refinement applies to captured records and imported test evidence.
export function consistentAccess(row: Candidate): row is Observation {
  if (row.kind === "delivery" || row.kind === "wake" || row.outcome === "threw") return true
  if (!reached(row)) return false
  if (row.kind === "system") {
    return (
      row.policy === "skipped" &&
      row.outcome !== "signedOut" &&
      row.identity === (row.outcome === "denied" ? "authenticated" : "system")
    )
  }
  if (row.outcome === "signedOut") return row.identity === "missing" && row.policy === "skipped"
  if (row.identity !== "anonymous" && row.identity !== "authenticated") return false
  if (row.outcome === "denied") return row.policy === "denied"
  return row.policy === "allowed" || row.policy === "skipped"
}
