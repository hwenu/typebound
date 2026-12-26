import { isGate } from "./effects.js"
import { revisionOf, type Manifest } from "./manifest.js"
import { record, TypeboundError, type Data } from "./schema.js"

// Validate the wire representation before either report reads an imported JSON catalogue.
function exact(value: Data, keys: string) {
  const expected = keys.split(" ")
  return Reflect.ownKeys(value).length === expected.length && expected.every((k) => Object.hasOwn(value, k))
}
function name(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)*$/.test(value)
}
function list(value: unknown, item: (entry: unknown) => boolean) {
  return Array.isArray(value) && Object.keys(value).length === value.length && value.every(item)
}
function labels(value: unknown) {
  return Array.isArray(value) && list(value, name) && new Set(value).size === value.length
}
function shape(value: unknown) {
  return (
    value === "opaque" ||
    list(
      value,
      (f) =>
        record(f) &&
        exact(f, "name type optional") &&
        typeof f.name === "string" &&
        typeof f.optional === "boolean" &&
        typeof f.type === "string" &&
        ["string", "boolean", "bigint", "number", "int64", "bytes", "null"].includes(f.type),
    )
  )
}
function operation(item: unknown) {
  if (!record(item) || !name(item.name) || !name(item.module) || !name(item.needs) || !shape(item.input))
    return false
  if (item.kind === "view") return exact(item, "module name kind needs input may") && labels(item.may)
  return (
    item.kind === "action" &&
    exact(item, "module name kind needs input rules effects receipt result") &&
    shape(item.receipt) &&
    (item.result === "opaque" || item.result === "receipt") &&
    labels(item.effects) &&
    list(
      item.rules,
      (r) => record(r) && exact(r, "reason countable") && name(r.reason) && typeof r.countable === "boolean",
    )
  )
}
function listener(item: unknown): item is Data {
  return (
    record(item) &&
    name(item.module) &&
    name(item.event) &&
    typeof item.index === "number" &&
    Number.isSafeInteger(item.index) &&
    item.index >= 0
  )
}
function valid(input: unknown): input is Manifest {
  return (
    record(input) &&
    exact(input, "version revision history modules permissions operations effects guards reactions carriers") &&
    input.version === 1 &&
    typeof input.revision === "string" &&
    typeof input.history === "boolean" &&
    labels(input.modules) &&
    labels(input.permissions) &&
    (input.carriers === null || labels(input.carriers)) &&
    list(input.operations, operation) &&
    list(
      input.effects,
      (e) =>
        record(e) &&
        name(e.name) &&
        (e.kind === "write"
          ? exact(e, "name kind")
          : (e.kind === "event" || e.kind === "job") && exact(e, "name kind payload") && shape(e.payload)),
    ) &&
    list(input.guards, (g) => listener(g) && exact(g, "module event index reason") && name(g.reason)) &&
    list(input.reactions, (r) => listener(r) && exact(r, "module event index effects") && labels(r.effects))
  )
}

function consistent(manifest: Manifest) {
  const { revision, carriers, ...content } = manifest
  if (revisionOf(content) !== revision || content.permissions.some(isGate)) return false
  const operations = new Map(content.operations.map((o) => [o.name, o.kind]))
  const effects = new Map(content.effects.map((e) => [e.name, e.kind]))
  if (operations.size !== content.operations.length || effects.size !== content.effects.length) return false
  for (const op of content.operations) {
    if (!content.modules.includes(op.module) || (!isGate(op.needs) && !content.permissions.includes(op.needs)))
      return false
    if (op.kind === "view") {
      if (op.needs === "system" || op.may.some((n) => operations.get(n) !== "action")) return false
    } else if (op.effects.some((n) => !effects.has(n))) return false
  }
  for (const rule of [...content.guards, ...content.reactions]) {
    if (!content.modules.includes(rule.module) || effects.get(rule.event) !== "event") return false
    if ("effects" in rule && rule.effects.some((n) => !effects.has(n) || effects.get(n) === "event")) return false
  }
  return !carriers?.some((n) => effects.get(n) !== "job")
}

export function inventory(value: unknown): Manifest {
  if (!valid(value) || !consistent(value))
    throw new TypeboundError("schema", "Expected a consistent version 1 manifest")
  return value
}
