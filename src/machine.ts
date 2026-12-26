import { named, TypeboundError } from "./schema.js"

type Graph = Readonly<Record<string, readonly string[]>>
type UnknownTargets<G extends Graph> = Exclude<G[keyof G][number], keyof G>
type ValidGraph<G extends Graph> = string extends G[keyof G][number]
  ? unknown
  : [UnknownTargets<G>] extends [never]
    ? unknown
    : { "Unknown state": UnknownTargets<G> }

export function machine<const G extends Graph>(spec: {
  name: string
  initial: NoInfer<keyof G & string>
  states: G & ValidGraph<NoInfer<G>>
}) {
  named(spec.name)
  const edges = new Map<string, readonly string[]>()
  for (const [from, targets] of Object.entries(spec.states)) {
    if (new Set(targets).size !== targets.length)
      throw new TypeboundError("transition", "Duplicate edge from " + from)
    edges.set(from, Object.freeze([...targets]))
  }
  const seen = new Set<string>([spec.initial])
  for (const state of seen) {
    const targets = edges.get(state)
    if (!targets) throw new TypeboundError("transition", "Unknown state " + state)
    for (const target of targets) seen.add(target)
  }
  if (seen.size !== edges.size) throw new TypeboundError("transition", "Unreachable state in " + spec.name)
  return Object.freeze({
    name: spec.name,
    initial: spec.initial,
    states: Object.freeze(Object.fromEntries(edges)),
    transition(from: keyof G & string, to: keyof G & string) {
      const kind: "allowed" | "illegal" = edges.get(from)?.includes(to) ? "allowed" : "illegal"
      return { kind, from, to }
    },
  })
}
