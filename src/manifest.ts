import type { Module } from "./compose.js"
import type { Effect, Key } from "./effects.js"
import { label } from "./host.js"
import { describeShape, type ShapeDescription } from "./schema.js"

type Header = {
  readonly name: string
  readonly module: string
  readonly needs: string
  readonly input: ShapeDescription
}
type ActionInfo = Header & {
  readonly kind: "action"
  readonly receipt: ShapeDescription
  readonly result: "receipt" | "opaque"
  readonly rules: readonly { readonly reason: string; readonly countable: boolean }[]
  readonly effects: readonly string[]
}
type ViewInfo = Header & { readonly kind: "view"; readonly may: readonly string[] }
type EffectInfo =
  | { readonly name: string; readonly kind: "write" }
  | { readonly name: string; readonly kind: "event" | "job"; readonly payload: ShapeDescription }
type Listener = { readonly module: string; readonly event: string; readonly index: number }

export type Manifest = {
  readonly version: 1
  readonly revision: string
  readonly history: boolean
  readonly modules: readonly string[]
  readonly permissions: readonly string[]
  readonly operations: readonly (ActionInfo | ViewInfo)[]
  readonly effects: readonly EffectInfo[]
  readonly guards: readonly (Listener & { readonly reason: string })[]
  readonly reactions: readonly (Listener & { readonly effects: readonly string[] })[]
  readonly carriers: readonly string[] | null
}
export type Description = {
  format: "manifest"
  carriers?: { readonly bindings?: readonly Key<"job">[] }
}

export function freeze<T>(data: T): T {
  if (data && typeof data === "object" && !Object.isFrozen(data)) {
    for (const child of Object.values(data)) freeze(child)
    Object.freeze(data)
  }
  return data
}

function order(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}
function names(items: readonly { name: string }[]) {
  return items.map((item) => item.name).sort()
}

// A change identifier for comparing inventories, never a credential or an authenticity check.
export function revisionOf(data: Omit<Manifest, "revision" | "carriers">) {
  const text = JSON.stringify(data, (_, value: unknown) =>
    typeof value === "object" && value && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => order(a, b)))
      : value,
  )
  let a = 2166136261,
    b = 0
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619)
    b = Math.imul(b, 31) + text.charCodeAt(i)
  }
  return `v1-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`
}

function describeEffect(effect: Effect): EffectInfo {
  const { name } = effect
  return effect.kind === "write"
    ? { name, kind: "write" }
    : { name, kind: effect.kind, payload: describeShape(effect.payload) }
}

export function catalogue<R, W>(
  modules: readonly Module<R, W>[],
  permissions: readonly string[],
  effects: ReadonlyMap<string, Effect>,
  history: boolean,
): Manifest {
  const operations: (ActionInfo | ViewInfo)[] = []
  for (const m of modules) {
    for (const op of m.actions ?? []) {
      operations.push({
        name: op.name,
        module: m.name,
        kind: "action",
        needs: label(op.needs),
        input: describeShape(op.input),
        rules: op.reasons.map((reason) => ({ reason, countable: !!op.details?.counts.includes(reason) })),
        effects: names(op.effects),
        receipt: describeShape(op.details?.receipt),
        result: op.details?.result ?? "opaque",
      })
    }
    for (const v of m.views ?? []) {
      operations.push({
        name: v.name,
        module: m.name,
        kind: "view",
        needs: label(v.needs),
        input: describeShape(v.input),
        may: names(v.may),
      })
    }
  }
  const content = {
    history,
    modules: names(modules),
    permissions: [...permissions].sort(),
    operations: operations.sort((a, b) => order(a.name, b.name)),
    effects: Array.from(effects.values(), describeEffect).sort((a, b) => order(a.name, b.name)),
    // A stable sort preserves execution priority within each event.
    guards: modules
      .flatMap((m) =>
        (m.guards ?? []).map((g, index) => ({
          module: m.name,
          event: g.event.name,
          index,
          reason: g.reason,
        })),
      )
      .sort((a, b) => order(a.event, b.event)),
    reactions: modules
      .flatMap((m) =>
        (m.reactions ?? []).map((r, index) => ({
          module: m.name,
          event: r.event.name,
          index,
          effects: names(r.effects),
        })),
      )
      .sort((a, b) => order(a.event, b.event)),
  }
  return freeze({ version: 1, revision: revisionOf({ version: 1, ...content }), ...content, carriers: null })
}

export function withCarriers(
  base: Manifest,
  description: Description,
  effects: ReadonlyMap<string, Effect>,
): Manifest {
  const bindings = description.carriers?.bindings
  if (!bindings) return base
  const carriers = bindings
    .filter((b) => effects.get(b.name)?.key === b.key)
    .map((b) => b.name)
    .sort()
  return Object.freeze({ ...base, carriers: Object.freeze(carriers) })
}
