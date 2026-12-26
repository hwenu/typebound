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
  prepare: (db: R, given: Given<I>, omit: (code: string) => boolean) => Promise<Plan<W>>
  receipt: (raw: unknown) => T
  present: (db: R, given: Given<I>, receipt: T) => Promise<O>
  file: (given: Given<I>, receipt: T) => string
}

function check<W>(steps: readonly Step<W>[], effects: readonly Effect[], followup = false) {
  let saved = false
  const events: Message<"event">[] = []
  for (const step of steps) {
    const kind = step.kind === "save" ? "write" : step.kind
    if (!effects.some((e) => e.key === step.source.key && e.kind === kind)) {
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
) {
  let result: unknown = {}
  for (const step of steps) {
    if (step.kind === "event") continue
    if (step.kind === "job") {
      if (!env.ports.enqueue) throw new TypeboundError("composition", "No queue")
      await env.ports.enqueue(tx, { name: step.source.name, payload: step.payload, now })
    } else {
      const value = await step.execute(tx)
      if (step.kind === "save") result = value
    }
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
  const { ports, testing } = env
  const input = op.parse(call.input)
  const base = await identify(ports, tx, op.needs, call.scope ?? "", system, testing)
  if (!base) return system ? { kind: "denied", needs: "system", ask: [] } : { kind: "signedOut" }
  const request = call.request ?? ""
  const history = ports.history
  if (history && !request) throw new TypeboundError("request", "History requires a request ID")
  if (!history && call.request !== undefined) throw new TypeboundError("request", "A request ID requires history")
  const id = { person: op.needs === "anyone" ? "" : base.person, request }
  const terms = history ? await history.terms(base.scope, op.name, input) : ""
  const prior = await history?.find(tx, id)
  if (prior) {
    if (prior.action !== op.name || prior.terms !== terms) return { kind: "otherTerms" }
    if (prior.kind === "refused") return refused(prior.because, prior.about)
    const receipt = op.receipt(prior.receipt)
    const given = { input, ...(await context(ports, tx, { ...base, scope: prior.scope })) }
    return success("already", await op.present(tx, given, receipt))
  }
  if (!system) {
    const decision = await authorize(ports, tx, base, op, input, testing)
    if (decision.kind === "no")
      return { kind: "denied", needs: decision.needs ?? label(op.needs), ask: decision.ask }
  }
  const given = { input, ...(await context(ports, tx, base)) }
  const { now, actor } = given
  const omit = (code: string) => testing?.omit?.includes(op.name + ":" + code) ?? false
  const line = { ...id, terms, action: op.name, at: now }
  const plan = await op.prepare(tx, given, omit)
  if (plan.blocked) {
    if (plan.count.length) {
      check(plan.count, op.effects, true)
      await apply(env, tx, plan.count, now, request)
      await history?.add(tx, { ...line, scope: base.scope, ...plan.reason })
    }
    return plan.reason
  }

  const { events, saved } = check(plan.steps, op.effects)
  if (!saved) op.receipt({})
  for (const event of events) {
    for (const rule of env.guards) {
      if (
        rule.event.key === event.source.key &&
        !omit(rule.reason) &&
        (await rule.blocks(tx, { actor, now }, event))
      ) {
        return refused(rule.reason)
      }
    }
  }
  const receipt = op.receipt(await apply(env, tx, plan.steps, now, request))
  const scope = op.file(given, receipt)
  const updated = { ...given, actor: { ...actor, scope } }
  for (const event of events) {
    for (const reaction of env.reactions) {
      if (reaction.event.key !== event.source.key) continue
      const extra = reaction.plan({ actor: updated.actor, now }, event, receipt)
      check(extra, reaction.effects, true)
      await apply(env, tx, extra, now, request)
    }
  }
  const entry: Entry = { ...line, kind: "done", scope, receipt }
  await history?.add(tx, { ...id, ...entry })
  return success("done", await op.present(tx, updated, receipt))
}

export function refused(because: string, about?: Data): Refused<string> {
  return { kind: "refused", because, ...(about ? { about } : {}) }
}
