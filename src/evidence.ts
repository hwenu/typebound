import { consistentAccess, type ActionRecord, type Observation, type Stage } from "./observation.js"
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
function only(value: object, allowed: string) {
  const keys = allowed.split(" ")
  return Object.keys(value).every((k) => keys.includes(k))
}
function validKeys(r: Observation) {
  const base =
    "version revision sequence durationMs trace intent execution kind name stage outcome" +
    (r.outcome === "threw" ? " error" : "")
  if (r.kind === "wake") return only(r, base + " job")
  if (r.kind === "delivery") return only(r, base + " job attempt carrier report waitMs")
  const op = base + " module needs identity policy"
  if (r.kind === "view") return only(r, op)
  return only(r, op + " history steps links truncated" + (r.outcome === "refused" ? " source reason counted" : ""))
}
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
    !value.attempted ||
    !count(value.completed) ||
    !count(value.failed) ||
    value.completed + value.failed > value.attempted
  )
    return false
  if (value.kind === "guard" || value.kind === "rule")
    if (!count(value.matched) || value.matched > value.completed) return false
  const base = "kind name attempted completed failed"
  if (value.kind === "guard" || value.kind === "reaction")
    return (
      typeof value.module === "string" &&
      count(value.index) &&
      only(value, base + " module index" + (value.kind === "guard" ? " matched" : ""))
    )
  if (value.kind === "rule") return only(value, base + " matched")
  if (value.kind !== "write" && value.kind !== "event" && value.kind !== "job") return false
  return (
    only(value, base + " via") &&
    (!("via" in value) ||
      (record(value.via) &&
        only(value.via, "module index") &&
        typeof value.via.module === "string" &&
        count(value.via.index)))
  )
}
// A veto ends at the proposal. A rule can run only its count steps.
// Missing rows are possible after truncation, but contradictory rows never are.
function coherent(r: ActionRecord) {
  const jobs = new Map<string, number>()
  let matched = 0,
    changed = false
  for (const s of r.steps) {
    if (s.kind === "job") jobs.set(s.name, (jobs.get(s.name) ?? 0) + s.completed)
    if (r.outcome === "threw") continue
    const proposed = r.outcome === "refused" && r.source === "guard" && s.kind === "event"
    if (s.failed || s.completed !== (proposed ? 0 : s.attempted)) return false
    if ((s.kind === "guard" || s.kind === "rule") && s.matched) {
      if (r.outcome !== "refused" || s.kind !== r.source || s.name !== r.reason) return false
      matched += s.matched
    }
    if (r.outcome !== "refused" || s.kind === "rule") continue
    if (r.source === "guard" && (s.kind === "guard" || proposed)) continue
    if (!r.counted || !(s.kind === "write" || s.kind === "job") || s.via) return false
    changed = true
  }
  if (r.outcome === "refused" && r.source !== "replay") {
    if (matched > 1 || (!r.truncated && (!matched || r.counted !== changed))) return false
  }
  for (const { name } of r.links) {
    const remaining = jobs.get(name)
    if (!remaining) return false
    jobs.set(name, remaining - 1)
  }
  return !!r.truncated || [...jobs.values()].every((n) => n === 0)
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
    !r.links.every((l) => record(l) && only(l, "name job") && typeof l.name === "string" && link(l.job))
  )
    return false
  if (!coherent(r)) return false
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
      return ["unchecked", "disabled", "miss", "stored", "replay", "conflict"].includes(r.history)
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
    !validKeys(r) ||
    !consistentAccess(r) ||
    ("durationMs" in r &&
      (typeof r.durationMs !== "number" || !Number.isFinite(r.durationMs) || r.durationMs < 0)) ||
    [r.intent, r.trace, r.execution].some(
      (id) => id !== undefined && (typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id)),
    )
  )
    return false
  if (
    r.outcome === "threw" &&
    !["unknown", "composition", "plan", "transition", "schema", "receipt", "request"].includes(r.error)
  )
    return false
  if (r.kind === "wake")
    return (
      r.name === null &&
      ["clock", "claim", "lookup", "schedule"].includes(r.stage) &&
      link(r.job) &&
      ["early", "gaveUp", "skipped", "threw"].includes(r.outcome)
    )
  if (r.kind === "delivery") {
    if (!count(r.attempt) || !r.attempt || !link(r.job)) return false
    if (r.outcome === "threw")
      return (
        ["carrier", "report", "schedule"].includes(r.stage) &&
        ["done", "retry", "failed"].includes(r.carrier) &&
        ["done", "already", "stale", "rejected", "failed", "skipped"].includes(r.report) &&
        (r.waitMs === null || count(r.waitMs))
      )
    if (r.stage !== "report" && !(r.stage === "schedule" && r.outcome === "waiting")) return false
    if (r.carrier !== "done" && r.carrier !== "retry") return false
    if (r.outcome === "stale" || r.outcome === "rejected") return r.report === r.outcome && r.waitMs === null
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
  return r.kind === "view"
    ? ["shown", "missing", "denied", "signedOut", "threw"].includes(r.outcome)
    : (r.kind === "action" || r.kind === "system") && decision(r, history)
}
