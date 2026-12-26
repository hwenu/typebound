import type { ActionRecord, Observation, Stage } from "./observation.js"
import { record } from "./schema.js"

const stages = new Set<Stage>([
  "entry",
  "input",
  "identity",
  "request",
  "history",
  "policy",
  "context",
  "reads",
  "rule",
  "plan",
  "guard",
  "write",
  "enqueue",
  "schedule",
  "receipt",
  "file",
  "reaction",
  "record",
  "result",
  "show",
  "hints",
])
const keys = new Set(
  "version revision sequence durationMs trace intent execution kind module name needs identity policy history stage outcome error steps links truncated source reason counted job attempt carrier report waitMs".split(
    " ",
  ),
)
function link(value: unknown) {
  return value === null || (typeof value === "string" && /^j-[a-z0-9]{1,7}-[a-z0-9]{1,7}$/.test(value))
}
export function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}
function step(value: unknown) {
  if (
    !record(value) ||
    typeof value.name !== "string" ||
    !count(value.attempted) ||
    !count(value.completed) ||
    !count(value.failed) ||
    value.completed + value.failed > value.attempted
  )
    return false
  if (value.kind === "guard" || value.kind === "rule")
    if (!count(value.matched) || value.matched > value.completed) return false
  if (value.kind === "guard" || value.kind === "reaction")
    return typeof value.module === "string" && count(value.index)
  if (value.kind === "rule") return true
  if (value.kind !== "write" && value.kind !== "event" && value.kind !== "job") return false
  return !("via" in value) || (record(value.via) && typeof value.via.module === "string" && count(value.via.index))
}
function decision(r: ActionRecord, history: boolean) {
  if (
    (r.history !== "disabled") !== history ||
    !count(r.truncated) ||
    !Array.isArray(r.steps) ||
    !Array.isArray(r.links)
  )
    return false
  if (
    r.steps.length > 32 ||
    r.links.length > 32 ||
    !r.steps.every(step) ||
    !r.links.every((l) => record(l) && typeof l.name === "string" && link(l.job))
  )
    return false
  const empty = !r.steps.length && !r.links.length && !r.truncated
  switch (r.outcome) {
    case "already":
      return r.policy === "skipped" && r.history === "replay" && empty
    case "otherTerms":
      return r.policy === "skipped" && r.history === "conflict" && empty
    case "done":
      return r.history === (history ? "stored" : "disabled")
    case "denied":
    case "signedOut":
      return empty && ["disabled", "unchecked", "miss"].includes(r.history)
    case "refused":
      if (typeof r.reason !== "string" || typeof r.counted !== "boolean") return false
      if (r.source === "replay") return r.policy === "skipped" && r.history === "replay" && r.counted && empty
      return (
        (r.source === "rule" || (r.source === "guard" && !r.counted)) &&
        r.history === (history ? (r.counted ? "stored" : "miss") : "disabled")
      )
    case "threw":
      return true
    default:
      return false
  }
}

// Fail closed on corrupt evidence, including JSON from other producer versions.
export function usable(r: Observation, history: boolean) {
  if (
    !record(r) ||
    r.version !== 1 ||
    !r.revision ||
    !count(r.sequence) ||
    !r.sequence ||
    Object.keys(r).some((k) => !keys.has(k))
  )
    return false
  if (
    r.outcome === "threw" &&
    !["unknown", "composition", "plan", "transition", "schema", "receipt", "request"].includes(r.error)
  )
    return false
  if (r.kind === "wake") return link(r.job) && ["early", "gaveUp", "skipped", "threw"].includes(r.outcome)
  if (r.kind === "delivery") {
    if (!count(r.attempt) || !r.attempt || !link(r.job)) return false
    if (r.outcome === "threw") return true
    if (r.outcome === "stale" || r.outcome === "rejected") return r.report === r.outcome
    if (r.report !== "done" && r.report !== "already") return false
    if (r.outcome === "waiting") return r.carrier === "retry" && count(r.waitMs) && r.waitMs > 0
    return (
      r.waitMs === null &&
      ((r.outcome === "sent" && r.carrier === "done") || (r.outcome === "gaveUp" && r.carrier === "retry"))
    )
  }
  if (
    !stages.has(r.stage) ||
    !["skipped", "allowed", "denied", "error"].includes(r.policy) ||
    !["skipped", "authenticated", "anonymous", "system", "missing", "error"].includes(r.identity)
  )
    return false
  return r.kind === "view" || decision(r, history)
}
