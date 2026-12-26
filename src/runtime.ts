import type { Attempt } from "./attempt.js"
import type { Effect, Followup, Message, Step } from "./effects.js"
import {
  authorize,
  context,
  identify,
  label,
  type Answer,
  type Call,
  type Entry,
  type Given,
  type Operation,
  type Ports,
  type Probe,
  type Refused,
} from "./host.js"
import type { Guard, Reaction } from "./rules.js"
import { TypeboundError, record, type Data } from "./schema.js"

export type Runtime<R, W extends R> = {
  attempt?: Attempt
  ports: Ports<R, W>
  testing: Probe | undefined
  guards: readonly Guard<R>[]
  reactions: readonly Reaction<W>[]
}

type Plan<W> =
  | { blocked: true; reason: Refused<string>; count: readonly Followup<W>[] }
  | { blocked: false; steps: readonly Step<W>[] }

export type Program<R, W extends R, I extends Data, T extends Data, O extends Data> = Operation & {
  parse: (raw: unknown) => I
  prepare: (db: R, given: Given<I>, omit: (code: string) => boolean, attempt?: Attempt) => Promise<Plan<W>>
  receipt: (raw: unknown) => T
  present: (db: R, given: Given<I>, receipt: T) => Promise<O>
  file: (given: Given<I>, receipt: T) => string
}

function check<W>(steps: readonly Step<W>[], effects: readonly Effect[], followup = false) {
  let saved = false
  const events: Message<"event">[] = []
  for (const step of steps) {
    const kind = step.kind === "save" ? "write" : step.kind
    if (!effects.some((e) => e.key === step.source.key && e.kind === kind && e.name === step.source.name)) {
      throw new TypeboundError("plan", "Undeclared effect " + step.source.name)
    }
    if (followup && (step.kind === "save" || step.kind === "event")) {
      throw new TypeboundError("plan", "Follow-up steps cannot save a receipt or emit events")
    }
    if (step.kind === "event") events.push(step)
    if (step.kind === "save") {
      if (saved) throw new TypeboundError("plan", "Multiple receipt writes")
      saved = true
    }
  }
  return { events, saved }
}

async function apply<R, W extends R>(
  env: Runtime<R, W>,
  tx: W,
  steps: readonly Step<W>[],
  now: number,
  request: string,
  reaction?: number,
) {
  let result: unknown = {}
  for (const step of steps) {
    if (step.kind === "event") continue
    env.attempt?.effect(step.source.key, reaction)
    if (step.kind === "job") {
      if (!env.ports.enqueue) throw new TypeboundError("composition", "No queue")
      const job = { name: step.source.name, payload: step.payload, now }
      if (env.attempt) await env.ports.enqueue(tx, job, env.attempt.linked)
      else await env.ports.enqueue(tx, job)
    } else {
      const value = await step.execute(tx)
      if (step.kind === "save") result = value
    }
    env.attempt?.complete()
    env.testing?.afterStep?.(request)
  }
  return result
}

function success<O extends Data>(kind: "already" | "done", value: O) {
  if (!record(value) || Object.hasOwn(value, "kind"))
    throw new TypeboundError("receipt", "Result must be a record without kind")
  return { kind, ...value }
}

export async function run<R, W extends R, I extends Data, T extends Data, O extends Data>(
  tx: W,
  env: Runtime<R, W>,
  op: Program<R, W, I, T, O>,
  call: Call<I>,
  system: boolean,
): Promise<Answer<O, string>> {
  const { ports, testing, attempt } = env
  attempt?.at("input")
  const input = op.parse(call.input)
  attempt?.at("identity")
  const base = await identify(ports, tx, op.needs, call.scope ?? "", system, testing)
  attempt?.identified(base)
  if (!base) return system ? { kind: "denied", needs: "system", ask: [] } : { kind: "signedOut" }
  attempt?.at("request")
  const request = call.request ?? ""
  const history = ports.history
  if (history && !request) throw new TypeboundError("request", "History requires a request ID")
  if (!history && call.request !== undefined) throw new TypeboundError("request", "A request ID requires history")
  const id = { person: op.needs === "anyone" ? "" : base.person, request }
  if (history) attempt?.at("history")
  const terms = history ? await history.terms(base.scope, op.name, input) : ""
  const prior = await history?.find(tx, id)
  if (prior) {
    if (prior.action !== op.name || prior.terms !== terms) {
      attempt?.found("conflict")
      return { kind: "otherTerms" }
    }
    attempt?.found("replay")
    if (prior.kind === "refused") return refused(prior.because, prior.about)
    attempt?.at("receipt")
    const receipt = op.receipt(prior.receipt)
    attempt?.at("context")
    const given = { input, ...(await context(ports, tx, { ...base, scope: prior.scope })) }
    attempt?.at("result")
    return success("already", await op.present(tx, given, receipt))
  }
  if (history) attempt?.found("miss")
  if (!system) {
    attempt?.at("policy")
    const decision = await authorize(ports, tx, base, op, input, testing)
    attempt?.authorized(
      decision.kind === "yes",
      op.needs !== "anyone" && op.needs !== "yourself" && !testing?.omit?.includes("may"),
    )
    if (decision.kind === "no")
      return { kind: "denied", needs: decision.needs ?? label(op.needs), ask: decision.ask }
  }
  attempt?.at("context")
  const given = { input, ...(await context(ports, tx, base)) }
  const { now, actor } = given
  const omit = (code: string) => testing?.omit?.includes(op.name + ":" + code) ?? false
  const line = { ...id, terms, action: op.name, at: now }
  const plan = await op.prepare(tx, given, omit, attempt)
  if (plan.blocked) {
    if (plan.count.length) {
      attempt?.count()
      attempt?.at("plan")
      check(plan.count, op.effects, true)
      await apply(env, tx, plan.count, now, request)
      if (history) attempt?.at("record")
      await history?.add(tx, { ...line, scope: base.scope, ...plan.reason })
      if (history) attempt?.found("stored")
    }
    return plan.reason
  }

  const { events, saved } = check(plan.steps, op.effects)
  if (attempt) for (const event of events) attempt.effect(event.source.key)
  if (!saved) {
    attempt?.at("receipt")
    op.receipt({})
  }
  for (const event of events) {
    for (const [position, rule] of env.guards.entries()) {
      if (rule.event.key !== event.source.key || omit(rule.reason)) continue
      attempt?.listener("guard", position, rule.reason)
      const blocks = await rule.blocks(tx, { actor, now }, event)
      attempt?.complete(blocks)
      if (blocks) return refused(rule.reason)
    }
  }
  const value = await apply(env, tx, plan.steps, now, request)
  attempt?.at("receipt")
  const receipt = op.receipt(value)
  attempt?.at("file")
  const scope = op.file(given, receipt)
  attempt?.applied()
  const updated = { ...given, actor: { ...actor, scope } }
  for (const event of events) {
    for (const [position, reaction] of env.reactions.entries()) {
      if (reaction.event.key !== event.source.key) continue
      attempt?.listener("reaction", position, reaction.event.name)
      const extra = reaction.plan({ actor: updated.actor, now }, event, receipt)
      check(extra, reaction.effects, true)
      attempt?.complete()
      await apply(env, tx, extra, now, request, position)
    }
  }
  const entry: Entry = { ...line, kind: "done", scope, receipt }
  if (history) attempt?.at("record")
  await history?.add(tx, { ...id, ...entry })
  if (history) attempt?.found("stored")
  attempt?.at("result")
  return success("done", await op.present(tx, updated, receipt))
}

export function refused(because: string, about?: Data): Refused<string> {
  return { kind: "refused", because, ...(about ? { about } : {}) }
}
