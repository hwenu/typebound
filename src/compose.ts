import { revisions } from "./correlation.js"
import { catalogue, withCarriers, type Description, type Manifest } from "./manifest.js"
import { attempts } from "./attempt.js"
import type { Diagnostics } from "./observation.js"
import type { Action } from "./action.js"
import { isGate, type Effect, type Key } from "./effects.js"
import {
  connect,
  label,
  type Access,
  type Answer,
  type Call,
  type Header,
  type Operation,
  type Ports,
  type Probe,
} from "./host.js"
import type { Guard, Reaction } from "./rules.js"
import { named, TypeboundError, type Data } from "./schema.js"
import type { Listing, View } from "./view.js"

export type Module<R, W> = {
  name: string
  actions?: readonly Operation[]
  views?: readonly Listing[]
  guards?: readonly Guard<R>[]
  reactions?: readonly Reaction<W>[]
}
type Installed<T> = {
  readonly [K in keyof T]: K extends "actions" | "views" | "guards" | "reactions" ? Readonly<T[K]> : T[K]
}
type Inventory<T extends readonly unknown[]> = { readonly [I in keyof T]: Installed<T[I]> }
type Names = readonly { name: string }[]
type Duplicates<T extends Names, Seen extends string = never> = T extends readonly [
  infer H extends { name: string },
  ...infer Tail extends Names,
]
  ? string extends H["name"]
    ? never
    : H["name"] extends Seen
      ? H["name"]
      : Duplicates<Tail, Seen | H["name"]>
  : never
type List<T, K extends PropertyKey> = T extends Record<K, infer L extends Names> ? L : []
type Flatten<M extends Names> = M extends readonly [infer H, ...infer T extends Names]
  ? [...List<H, "actions">, ...List<H, "views">, ...Flatten<T>]
  : []
type Dup<M extends Names, P extends Names> = Duplicates<M> | Duplicates<P> | Duplicates<Flatten<M>>
export type All<M extends Names> = List<M[number], "actions">[number] | List<M[number], "views">[number]
type RequiredPermissions<M extends Names> = Exclude<Extract<All<M>, Header>["needs"], string>
type Missing<M extends Names, P extends Names> = Exclude<RequiredPermissions<M>["name"], P[number]["name"]>
type Members<T, K extends string> = T extends Record<K, readonly unknown[]> ? T[K][number] : never
type Rules<M extends Names> = Members<M[number], "guards"> | Members<M[number], "reactions">
type ListensTo<T> = T extends { event: { name: infer N extends string } } ? N : never
type Orphans<M extends Names> = Exclude<ListensTo<Rules<M>>, EventNames<Extract<All<M>, Operation>>>
export type Planned<M extends Names> = Members<All<M> | Members<M[number], "reactions">, "effects">
type NeedsPolicy<M extends Names> = Exclude<Extract<All<M>, Header>["needs"], "system" | "anyone" | "yourself">
type RequiredPorts<M extends Names> =
  | ([Extract<Planned<M>, Key<"job">>] extends [never] ? never : "enqueue")
  | ([NeedsPolicy<M>] extends [never] ? never : "may")
type Check<K extends string, Problem> = [Problem] extends [never] ? unknown : Record<K, Problem>
type Valid<M extends Names, P extends Names, Host> = Check<"Duplicate name", Dup<M, P>> &
  Check<"Unregistered permission", Missing<M, P>> &
  Check<"No matching emitter", Orphans<M>> &
  Check<"Missing port", Exclude<RequiredPorts<M>, keyof Host>>

type EventNames<A extends Operation> = Extract<A["effects"][number], { kind: "event" }>["name"]
type GuardReasons<M, E extends string> = M extends { guards: readonly (infer G)[] }
  ? G extends { event: { name: E }; reason: infer Why extends string }
    ? Why
    : never
  : never
export type Reasons<A extends Operation, M extends readonly unknown[] = []> =
  A["reasons"][number] | GuardReasons<M[number], EventNames<A>>

type Configuration<
  R,
  W extends R,
  M extends readonly Module<R, W>[],
  P extends readonly Key<"permission">[],
  Host extends Ports<R, W>,
> = Diagnostics<R> & {
  modules: M
  permissions?: P
  ports: Host & Ports<R, W>
  testing?: Probe
} & Valid<NoInfer<M>, NoInfer<P>, NoInfer<Host>>

function fail(message: string): never {
  throw new TypeboundError("composition", message)
}

function unique<T extends { name: string }>(entries: readonly T[]) {
  const index = new Map<string, T>()
  for (const item of entries) {
    named(item.name)
    if (index.has(item.name)) fail("Duplicate name " + item.name)
    index.set(item.name, item)
  }
  return index
}

function checkEffects(effects: readonly Effect[], seen: Map<string, Effect>, queue: boolean) {
  for (const item of unique(effects).values()) {
    const existing = seen.get(item.name)
    if (existing && existing.key !== item.key) fail("Conflicting declarations for " + item.name)
    if (item.kind === "job" && !queue) fail("Missing queue for " + item.name)
    seen.set(item.name, item)
  }
}

type Tracking<P> = P extends { history: object } ? true : "history" extends keyof P ? boolean : false
function tracking<P>(ports: P): Tracking<P>
function tracking(ports: { history?: unknown }) {
  return !!ports?.history
}
export type Request<H extends boolean> = boolean extends H
  ? { request?: string }
  : H extends true
    ? { request: string }
    : { request?: never }
export type Public = { needs: Exclude<Access, "system"> }

export function assembler<R, W extends R>() {
  return function compose<
    const M extends readonly Module<R, W>[],
    Host extends Ports<R, W>,
    const P extends readonly Key<"permission">[] = [],
  >(config: Configuration<R, W, M, P, Host>) {
    return assemble<R, W, M, Tracking<Host>>(config, tracking<Host>(config.ports))
  }
}
export type Application<R, W extends R, M extends readonly Module<R, W>[], H extends boolean> = ReturnType<
  typeof assemble<R, W, M, H>
>
function assemble<R, W extends R, M extends readonly Module<R, W>[], H extends boolean>(
  config: Diagnostics<R> & {
    modules: M
    ports: Ports<R, W>
    permissions?: readonly Key<"permission">[]
    testing?: Probe
  },
  tracksRequests: H,
) {
  const { testing } = config
  const ports = connect<R, W>(config.ports)
  if (!!ports.history !== tracksRequests) fail("Inconsistent history configuration")
  // Array.map widens tuples. Preserve each module's position for the public operation types.
  function mount<T extends readonly Module<R, W>[]>(source: T): Inventory<T>
  function mount(source: readonly Module<R, W>[]): readonly Module<R, W>[] {
    return Object.freeze(
      source.map((m) => {
        const copy = { ...m }
        if (m.actions) copy.actions = Object.freeze([...m.actions])
        if (m.views) copy.views = Object.freeze([...m.views])
        if (m.guards) copy.guards = Object.freeze([...m.guards])
        if (m.reactions) copy.reactions = Object.freeze([...m.reactions])
        return Object.freeze(copy)
      }),
    )
  }
  const inventory = mount(config.modules)
  const modules: readonly Module<R, W>[] = inventory
  unique(modules)
  const permissions = unique(config.permissions ?? [])
  for (const name of permissions.keys()) if (isGate(name)) fail("Reserved access rule " + name)
  const actions = modules.flatMap((m) => m.actions ?? [])
  const views = modules.flatMap((m) => m.views ?? [])
  const guards = modules.flatMap((m) => m.guards ?? [])
  const reactions = modules.flatMap((m) => m.reactions ?? [])
  const ops = unique<Header>([...actions, ...views])
  const effects = new Map<string, Effect>()
  const env = { ports, testing, guards, reactions }
  function installed(op: Header) {
    if (ops.get(op.name) !== op) fail("Operation is not installed: " + op.name)
  }
  for (const op of ops.values()) {
    const need = op.needs
    if (typeof need !== "string" && permissions.get(need.name)?.key !== need.key)
      fail("Unregistered permission for " + op.name)
    if (typeof need === "string" && !isGate(need)) fail("Unknown permission for " + op.name)
    if ((typeof need !== "string" || need === "membership") && !ports.may) fail("Missing policy for " + op.name)
  }
  for (const v of views) for (const target of v.may) installed(target)
  for (const op of actions) checkEffects(op.effects, effects, !!ports.enqueue)
  for (const rule of [...guards, ...reactions]) {
    if (effects.get(rule.event.name)?.key !== rule.event.key) fail("No matching emitter for " + rule.event.name)
  }
  for (const rule of reactions) {
    if (rule.effects.some((e) => e.kind === "event")) fail("A reaction cannot emit events")
    checkEffects(rule.effects, effects, !!ports.enqueue)
  }
  const codes = new Map<Operation, Set<string>>()
  for (const op of actions) {
    const checks = guards.filter((g) => op.effects.some((e) => e.key === g.event.key))
    const reasons = [...op.reasons, ...checks.map((g) => g.reason)]
    unique(reasons.map((name) => ({ name })))
    codes.set(op, new Set(reasons))
  }

  let manifest: Manifest | undefined
  function inventoryDescription() {
    return (manifest ??= catalogue(modules, [...permissions.keys()], effects, tracksRequests))
  }
  revisions.set(inventory, () => inventoryDescription().revision)
  const start =
    config.observe &&
    attempts<R, W>(
      {
        observe: config.observe,
        ...(config.timer && { timer: config.timer }),
        ...(config.correlate && { correlate: config.correlate }),
      },
      modules,
      effects,
      tracksRequests,
      inventoryDescription().revision,
    )
  type Registered = { name: All<M>["name"] }
  function declared<A extends Operation>(op: A, code: string): code is Reasons<A, M> {
    return codes.get(op)?.has(code) === true
  }
  async function execute<A extends Operation & Registered, I extends Data, O extends Data>(
    op: A & Pick<Action<R, W, I, O>, "invoke">,
    tx: W,
    call: Call<NoInfer<I>>,
    system: boolean,
  ): Promise<Answer<O, Reasons<A, M>>> {
    const attempt = start?.(system ? "system" : "action", op, tx)
    try {
      installed(op)
      const answer = await op.invoke(tx, attempt ? { ...env, attempt } : env, call, system)
      if (answer.kind !== "refused") {
        attempt?.answer(answer)
        return answer
      }
      const { because } = answer
      if (!declared(op, because)) throw new TypeboundError("receipt", "Unknown refusal for " + op.name)
      attempt?.answer(answer)
      return { ...answer, because }
    } catch (error) {
      attempt?.failed(error)
      throw error
    }
  }
  function run<A extends Operation & Registered & Public, I extends Data, O extends Data>(
    op: A & Pick<Action<R, W, I, O>, "invoke">,
    tx: W,
    call: Call<NoInfer<I>> & Request<H>,
  ) {
    return execute<A, I, O>(op, tx, call, false)
  }
  function system<A extends Operation & Registered, I extends Data, O extends Data>(
    op: A & Pick<Action<R, W, I, O>, "invoke"> & { needs: "system" },
    tx: W,
    call: Call<NoInfer<I>> & Request<H>,
  ) {
    return execute<A, I, O>(op, tx, call, true)
  }
  function look<I extends Data, T>(
    view: View<R, W, I, T> & Registered,
    db: R,
    call: Omit<Call<NoInfer<I>>, "request">,
  ) {
    const attempt = start?.("view", view, db)
    try {
      installed(view)
      const result = view.inspect(db, ports, call, testing, attempt)
      if (!attempt) return result
      return result.then(
        (value) => {
          attempt.view()
          return value
        },
        (error) => {
          attempt.failed(error)
          throw error
        },
      )
    } catch (error) {
      attempt?.failed(error)
      throw error
    }
  }
  function summary() {
    return modules.map((m) => ({
      module: m.name,
      actions: (m.actions ?? []).map((a) => ({
        name: a.name,
        needs: label(a.needs),
        refusals: [...(codes.get(a) ?? [])],
        effects: a.effects.map((e) => ({ kind: e.kind, name: e.name })),
      })),
      views: (m.views ?? []).map((v) => ({ name: v.name, needs: label(v.needs), may: v.may.map((a) => a.name) })),
      guards: (m.guards ?? []).map((g) => ({ event: g.event.name, reason: g.reason })),
      reactions: (m.reactions ?? []).map((r) => ({ event: r.event.name, effects: r.effects.map((e) => e.name) })),
    }))
  }
  function describe(options: Description): Manifest
  function describe(): ReturnType<typeof summary>
  function describe(options?: Description) {
    if (!options) return summary()
    return withCarriers(inventoryDescription(), options, effects)
  }
  return Object.freeze({ run, system, look, describe, tracksRequests, modules: inventory })
}
