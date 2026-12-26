import type { Module } from "./compose.js"
import type { Effect } from "./effects.js"
import { label, type Header, type Answer } from "./host.js"
import type { ActionRecord, Decision, Diagnostics, Link, Stage, StepCounts } from "./observation.js"
import { begin, failure } from "./observe.js"

type Source = { module: string; index: number }
type Listeners = Record<"guard" | "reaction", Source[]>
type Kind = "action" | "system" | "view"
type Origin = { module: string | null; name: string | null; needs: string | null }
type Send = NonNullable<ReturnType<typeof begin>>
const limit = 32

/** Index trusted declarations once. Never use names from a caller's reference or a planned command. */
export function attempts<R, W extends R>(
  host: Diagnostics<R>,
  modules: readonly Module<R, W>[],
  effects: ReadonlyMap<string, Effect>,
  history: boolean,
  revision: string,
) {
  const origins = new Map<object, Origin>()
  const listeners: Listeners = { guard: [], reaction: [] }
  const declared = new Map(Array.from(effects.values(), (effect) => [effect.key, effect]))
  for (const m of modules) {
    for (const op of [...(m.actions ?? []), ...(m.views ?? [])]) {
      origins.set(op, { module: m.name, name: op.name, needs: label(op.needs) })
    }
    m.guards?.forEach((_, index) => listeners.guard.push({ module: m.name, index }))
    m.reactions?.forEach((_, index) => listeners.reaction.push({ module: m.name, index }))
  }
  return (kind: Kind, op: Header, ctx: R) => {
    const send = begin(host, ctx, revision)
    if (send)
      return new Attempt(
        kind,
        origins.get(op) ?? { name: null, module: null, needs: null },
        send,
        declared,
        listeners,
        history,
      )
    return undefined
  }
}

const empty: { steps: readonly []; links: readonly []; truncated: 0 } = { steps: [], links: [], truncated: 0 }
export class Attempt {
  private readonly kind: Kind
  private readonly origin: Origin
  private readonly send: Send
  private readonly declared: ReadonlyMap<symbol, Effect>
  private readonly listeners: Listeners
  private readonly steps: StepCounts[] = []
  private readonly links: Link[] = []
  private truncated = 0
  private link: string | null = null
  readonly linked = (alias: string, scheduling?: boolean) => {
    if (typeof alias === "string" && /^j-[0-9a-z]{1,7}-[0-9a-z]{1,7}$/.test(alias)) this.link = alias
    if (scheduling) this.at("schedule")
  }
  private current: StepCounts | undefined
  private stage: Stage = "entry"
  private identity: ActionRecord["identity"] = "skipped"
  private policy: ActionRecord["policy"] = "skipped"
  private history: Decision["history"]
  private blockedBy: "rule" | "guard" = "rule"
  private counted = false
  private viewOutcome: "shown" | "missing" | "signedOut" | "denied" = "missing"

  constructor(
    kind: Kind,
    origin: Origin,
    send: Send,
    declared: ReadonlyMap<symbol, Effect>,
    listeners: Listeners,
    history: boolean,
  ) {
    this.kind = kind
    this.origin = origin
    this.send = send
    this.declared = declared
    this.listeners = listeners
    this.history = history ? "unchecked" : "disabled"
  }
  at(stage: Stage) {
    this.stage = stage
  }
  identified(base: { person: string } | null) {
    this.identity =
      this.kind === "system"
        ? base
          ? "system"
          : "authenticated"
        : !base
          ? "missing"
          : base.person
            ? "authenticated"
            : "anonymous"
    if (!base) this.viewOutcome = "signedOut"
  }
  authorized(allowed: boolean, checked: boolean) {
    if (checked) this.policy = allowed ? "allowed" : "denied"
    if (!allowed) this.viewOutcome = "denied"
  }
  shown() {
    this.viewOutcome = "shown"
  }
  found(status: "miss" | "replay" | "conflict" | "stored") {
    this.history = status
  }
  count() {
    this.counted = true
  }
  private start(step: StepCounts) {
    const row = this.steps.find(
      (s) =>
        s.kind === step.kind &&
        s.name === step.name &&
        (!("via" in step) ? !("via" in s) : "via" in s && s.via === step.via) &&
        (!("module" in step) || ("module" in s && s.module === step.module && s.index === step.index)),
    )
    if (!row && this.steps.length >= limit) {
      this.truncated++
      this.current = undefined
      return
    }
    if (!row) this.steps.push(step)
    this.current = row ?? step
    this.current.attempted++
  }
  rule(name: string) {
    this.at("rule")
    this.start({ kind: "rule", name, matched: 0, attempted: 0, completed: 0, failed: 0 })
  }
  listener(kind: "guard" | "reaction", position: number, name: string) {
    this.at(kind)
    const source = this.listeners[kind][position]
    if (!source) return
    const base = { ...source, name, attempted: 0, completed: 0, failed: 0 }
    this.start(kind === "guard" ? { ...base, kind, matched: 0 } : { ...base, kind })
  }
  effect(key: symbol, reaction?: number) {
    const effect = this.declared.get(key)
    if (!effect) return
    const { kind, name } = effect
    if (kind === "job") this.link = null
    if (kind !== "event") this.at(kind === "write" ? "write" : "enqueue")
    const via = reaction === undefined ? undefined : this.listeners.reaction[reaction]
    this.start({ kind, name, ...(via && { via }), attempted: 0, completed: 0, failed: 0 })
    if (kind === "event") this.current = undefined
  }
  applied() {
    for (const step of this.steps) if (step.kind === "event") step.completed = step.attempted
  }
  complete(matched = false) {
    const step = this.current
    if (!step) return
    step.completed++
    if (matched && (step.kind === "guard" || step.kind === "rule")) {
      step.matched++
      this.blockedBy = step.kind
    }
    if (step.kind === "job") {
      if (this.links.length < limit) this.links.push({ name: step.name, job: this.link })
      else this.truncated++
    }
    this.current = undefined
  }
  private base() {
    return { ...this.origin, stage: this.stage, identity: this.identity, policy: this.policy }
  }
  private activity() {
    return { steps: this.steps, links: this.links, truncated: this.truncated }
  }
  private decision(answer: Answer<{}, string>): Decision {
    const disabled = this.history === "disabled"
    switch (answer.kind) {
      case "done":
        return { ...this.activity(), outcome: "done", history: disabled ? "disabled" : "stored" }
      case "already":
        return { ...empty, outcome: "already", history: "replay", policy: "skipped" }
      case "otherTerms":
        return { ...empty, outcome: "otherTerms", history: "conflict", policy: "skipped" }
      case "refused": {
        const refusal: { outcome: "refused"; reason: string } = { outcome: "refused", reason: answer.because }
        if (this.history === "replay")
          return { ...empty, ...refusal, history: "replay", policy: "skipped", source: "replay", counted: true }
        if (this.counted)
          return {
            ...this.activity(),
            ...refusal,
            history: disabled ? "disabled" : "stored",
            source: "rule",
            counted: true,
          }
        return {
          ...this.activity(),
          ...refusal,
          history: disabled ? "disabled" : "miss",
          source: this.blockedBy,
          counted: false,
        }
      }
      case "signedOut":
      case "denied":
        return {
          ...empty,
          outcome: answer.kind,
          history: disabled ? "disabled" : this.history === "miss" ? "miss" : "unchecked",
        }
    }
  }
  answer(answer: Answer<{}, string>) {
    this.send((envelope) => ({
      ...envelope,
      ...this.base(),
      kind: this.kind === "system" ? "system" : "action",
      ...this.decision(answer),
    }))
  }
  view() {
    this.send((envelope) => ({ ...envelope, ...this.base(), kind: "view", outcome: this.viewOutcome }))
  }
  failed(error: unknown) {
    if (this.stage === "identity") this.identity = "error"
    if (this.stage === "policy") this.policy = "error"
    if (this.current) this.current.failed++
    this.send((envelope) => {
      const base = { ...envelope, ...this.base(), ...failure(error) }
      return this.kind === "view"
        ? { ...base, kind: "view" }
        : { ...base, kind: this.kind, history: this.history, ...this.activity() }
    })
  }
}
