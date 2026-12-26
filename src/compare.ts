import { inventory } from "./inventory.js"
import type { Manifest } from "./manifest.js"
import type { ShapeDescription } from "./schema.js"

export type Finding = {
  readonly path: string
  readonly severity: "breaking" | "review" | "additive" | "unknown"
  readonly before: unknown
  readonly after: unknown
}
type Severity = Finding["severity"]
function pairs<T>(old: readonly T[], next: readonly T[], key: (item: T) => string) {
  const a = new Map(old.map((item) => [key(item), item]))
  const b = new Map(next.map((item) => [key(item), item]))
  return [...new Set([...a.keys(), ...b.keys()])]
    .sort()
    .map((name) => ({ name, from: a.get(name), to: b.get(name) }))
}

/** Compare the effect of replacing the first declaration set with the second. */
export function compare(before: unknown, after: unknown): readonly Finding[] {
  const a = inventory(before),
    b = inventory(after)
  const rows: Finding[] = []
  function add(path: string, severity: Severity, from: unknown, to: unknown) {
    rows.push({ path, severity, before: from ?? null, after: to ?? null })
  }
  function change(path: string, from: unknown, to: unknown, severity: Severity = "review") {
    if (JSON.stringify(from) !== JSON.stringify(to)) add(path, severity, from, to)
  }
  function fields(path: string, from: ShapeDescription, to: ShapeDescription) {
    if (from === "opaque" || to === "opaque") return add(path, "unknown", from, to)
    for (const pair of pairs(from, to, (f) => f.name)) {
      const { name, from: x, to: y } = pair
      if (x && y && x.type === y.type && x.optional === y.optional) continue
      const widened = y?.optional && (!x || x.type === y.type)
      add(path + "." + name, widened ? "additive" : "breaking", x, y)
    }
  }
  const labels = (path: string, from: readonly string[], to: readonly string[], removed: Severity) => {
    for (const { name, from: x, to: y } of pairs(from, to, (n) => n))
      if (!x || !y) add(path + "." + name, x ? removed : "additive", x, y)
  }
  change("history", a.history, b.history, "breaking")
  labels("module", a.modules, b.modules, "review")
  labels("permission", a.permissions, b.permissions, "review")
  if (a.carriers && b.carriers) labels("carrier", a.carriers, b.carriers, "breaking")
  else if (a.carriers !== b.carriers) add("carriers", "unknown", a.carriers, b.carriers)
  for (const { name, from, to } of pairs(a.effects, b.effects, (e) => e.kind + "." + e.name)) {
    if (!from || !to) add(name, !from ? "additive" : from.kind === "job" ? "breaking" : "review", from, to)
    else if (from.kind !== "write" && to.kind !== "write") fields(name + ".payload", from.payload, to.payload)
  }
  for (const { name, from, to } of pairs(a.operations, b.operations, (o) => o.kind + "." + o.name)) {
    if (!from || !to) {
      add(name, from ? "breaking" : "additive", from, to)
      continue
    }
    fields(name + ".input", from.input, to.input)
    change(name + ".module", from.module, to.module)
    change(name + ".needs", from.needs, to.needs)
    if (from.kind === "view" && to.kind === "view") change(name + ".may", from.may, to.may)
    if (from.kind !== "action" || to.kind !== "action") continue
    fields(name + ".receipt", from.receipt, to.receipt)
    if (from.result === "opaque" || to.result === "opaque")
      add(name + ".result", "unknown", from.result, to.result)
    change(name + ".effects", from.effects, to.effects)
    for (const rule of pairs(from.rules, to.rules, (r) => r.reason)) {
      const path = name + ".refusals." + rule.name
      if (!rule.from || !rule.to) add(path, rule.from ? "breaking" : "review", rule.from, rule.to)
      else change(path + ".countable", rule.from.countable, rule.to.countable)
    }
    change(
      name + ".priority",
      from.rules.map((r) => r.reason),
      to.rules.map((r) => r.reason),
    )
  }
  function listeners(m: Manifest) {
    return [
      ...m.guards.map((g) => ["guard", g.module, g.event, g.reason]),
      ...m.reactions.map((r) => ["reaction", r.module, r.event, ...r.effects]),
    ]
  }
  labels(
    "guard",
    a.guards.map((g) => g.event + "." + g.reason),
    b.guards.map((g) => g.event + "." + g.reason),
    "breaking",
  )
  change("listeners", listeners(a), listeners(b))
  return rows.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0))
}
