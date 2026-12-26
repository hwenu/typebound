import { inventory } from "./inventory.js"
import type { Snapshot } from "./capture.js"
import type { Manifest } from "./manifest.js"
import type { Observation, StepCounts } from "./observation.js"
import { count, usable } from "./evidence.js"
import { TypeboundError } from "./schema.js"

type Operation = Manifest["operations"][number]
type Row = {
  name: string
  expected: Set<string>
  hits: Set<string>
  attempts: number
  failures: number
}
function row(name: string, expected: string[]): Row {
  return { name, expected: new Set(expected), hits: new Set(), attempts: 0, failures: 0 }
}

function expected(op: Operation, m: Manifest) {
  const list = op.kind === "view" ? ["shown", "missing"] : ["done"]
  if (op.needs !== "anyone" && op.needs !== "system") list.push("signedOut")
  if (op.needs !== "anyone" && op.needs !== "yourself") list.push("denied")
  if (op.kind === "view") return list
  if (m.history) list.push("already", "otherTerms")
  for (const rule of op.rules) {
    list.push("refused:" + rule.reason)
    if (rule.countable) {
      list.push("counted:" + rule.reason)
      if (m.history) list.push("replay:" + rule.reason)
    }
  }
  const effects = new Map(m.effects.map((e) => [e.name, e.kind]))
  for (const name of op.effects) {
    list.push(effects.get(name) + ":" + name)
    for (const g of m.guards)
      if (g.event === name) list.push("guard:" + g.reason + ":passed", "guard:" + g.reason + ":blocked")
    for (const r of m.reactions)
      if (r.event === name) {
        const source = "reaction:" + r.module + ":" + r.index
        list.push(source)
        for (const e of r.effects) list.push(source + "/" + effects.get(e) + ":" + e)
      }
  }
  return list
}

// Verify even the steps which would not earn credit. A known name in the
// wrong module or a job that does not belong to this operation is bad evidence.
function declared(m: Manifest, op: Extract<Operation, { kind: "action" }>, r: Attempt) {
  const guards = m.guards.filter((g) => op.effects.includes(g.event))
  const reactions = m.reactions.filter((x) => op.effects.includes(x.event))
  function registered(step: Readonly<StepCounts>) {
    if (step.kind === "rule") return op.rules.some((x) => x.reason === step.name)
    if (step.kind === "guard")
      return guards.some((g) => g.module === step.module && g.index === step.index && g.reason === step.name)
    if (step.kind === "reaction")
      return reactions.some((x) => x.module === step.module && x.index === step.index && x.event === step.name)
    const via = step.via
    if (
      via &&
      !r.truncated &&
      !r.steps.some((s) => s.kind === "reaction" && s.module === via.module && s.index === via.index)
    )
      return false
    const owner = via ? reactions.find((x) => x.module === via.module && x.index === via.index) : op
    return (
      owner?.effects.includes(step.name) && m.effects.some((e) => e.name === step.name && e.kind === step.kind)
    )
  }
  if (!r.steps.every(registered)) return false
  if (!r.truncated && r.outcome !== "threw") {
    function paired(binding: (typeof guards)[number] | (typeof reactions)[number]) {
      const kind = "reason" in binding ? "guard" : "reaction"
      const proposed = r.steps.find((s) => s.kind === "event" && s.name === binding.event)?.attempted ?? 0
      const runs =
        r.steps.find((s) => s.kind === kind && s.module === binding.module && s.index === binding.index)
          ?.attempted ?? 0
      // A veto may interrupt guard evaluation. Reactions start only after all guards pass.
      return r.outcome === "done" ? runs === proposed : runs <= proposed
    }
    if (!guards.every(paired) || !reactions.every(paired)) return false
  }
  if (r.outcome !== "refused") return true
  return r.source === "guard"
    ? guards.some((g) => g.reason === r.reason)
    : op.rules.some((rule) => rule.reason === r.reason && (!r.counted || rule.countable))
}

function completed(step: Readonly<StepCounts>) {
  const list: string[] = []
  if (!step.completed || step.kind === "rule") return list
  if (step.kind === "guard") {
    if (step.matched) list.push("guard:" + step.name + ":blocked")
    if (step.completed > step.matched) list.push("guard:" + step.name + ":passed")
  } else if (step.kind === "reaction") list.push("reaction:" + step.module + ":" + step.index)
  else {
    const parent = step.via ? "reaction:" + step.via.module + ":" + step.via.index + "/" : ""
    list.push(parent + step.kind + ":" + step.name)
  }
  return list
}

type Attempt = Extract<Observation, { kind: "action" | "system" }>
function behaviours(r: Attempt) {
  const result: string[] = []
  if (r.outcome === "threw") return result
  if (r.outcome === "refused") {
    if (r.source === "replay") return ["replay:" + r.reason]
    if (r.source === "rule") result.push("refused:" + r.reason)
    if (r.counted) result.push("counted:" + r.reason)
  } else result.push(r.outcome)
  if (r.history !== "replay") for (const step of r.steps) result.push(...completed(step))
  return result
}

function summarize(row: Row) {
  const { name, expected, hits, attempts, failures } = row
  return {
    name,
    attempts,
    failures,
    hits: [...hits].sort(),
    misses: [...expected].filter((n) => !hits.has(n)).sort(),
  }
}
function add(row: Row, labels: string[], failed: boolean) {
  if (!labels.every((label) => row.expected.has(label))) return false
  row.attempts++
  if (failed) row.failures++
  for (const label of labels) row.hits.add(label)
  return true
}

/** Scores observed executions, never commits. Unknown or lost records are visible gaps. */
export function coverage(manifest: Manifest, snapshot: Snapshot) {
  const m = inventory(manifest)
  if (!snapshot || !Array.isArray(snapshot.records) || !count(snapshot.dropped))
    throw new TypeboundError("schema", "Invalid observation snapshot")
  const issues = new Set<string>()
  if (snapshot.dropped) issues.add("dropped")
  if (snapshot.sampled) issues.add("sampled")
  const operations = new Map(m.operations.map((op) => [op.name, { op, line: row(op.name, expected(op, m)) }]))
  const jobs = new Map(
    m.effects.filter((e) => e.kind === "job").map((e) => [e.name, row(e.name, ["sent", "waiting", "gaveUp"])]),
  )
  const sequences = new Set<number>()
  let low = Infinity,
    high = 0
  function accept(r: Observation) {
    if (!usable(r, m.history)) return false
    if (r.revision !== m.revision)
      throw new TypeboundError("schema", "Observation belongs to a different manifest")
    if (sequences.has(r.sequence)) {
      issues.add("sequence")
      return true
    }
    sequences.add(r.sequence)
    low = Math.min(r.sequence, low)
    high = Math.max(r.sequence, high)
    if (r.kind === "wake") return true
    if (!r.name) return false
    const failed = r.outcome === "threw"
    if (r.kind === "delivery") {
      const job = jobs.get(r.name)
      if (!job) return false
      return add(job, failed || r.outcome === "stale" || r.outcome === "rejected" ? [] : [r.outcome], failed)
    }
    const target = operations.get(r.name)
    if (!target || r.module !== target.op.module || r.needs !== target.op.needs) return false
    const { op, line } = target
    if (r.kind === "view") return op.kind === "view" && add(line, failed ? [] : [r.outcome], failed)
    if (op.kind !== "action" || r.kind !== (op.needs === "system" ? "system" : "action")) return false
    if (!declared(m, op, r)) return false
    if (r.truncated) issues.add("truncated")
    return add(line, behaviours(r), failed)
  }
  for (const r of snapshot.records) if (!accept(r)) issues.add("unknown")
  if (sequences.size && high - low + 1 !== sequences.size) issues.add("sequence")
  const actionRows = Array.from(operations.values(), ({ line }) => summarize(line))
  const jobRows = Array.from(jobs.values(), summarize)
  const rows = [...actionRows, ...jobRows]
  const evidence: "complete" | "incomplete" = issues.size ? "incomplete" : "complete"
  return {
    revision: m.revision,
    evidence,
    issues: [...issues].sort(),
    hit: rows.reduce((n, line) => n + line.hits.length, 0),
    total: rows.reduce((n, line) => n + line.hits.length + line.misses.length, 0),
    operations: actionRows,
    jobs: jobRows,
  }
}
