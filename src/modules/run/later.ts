import { ok } from "#modules/result/service.js"
import { loggedOnly, parse } from "#modules/language/fields.js"
import type { Actor } from "#modules/language/role.js"
import type { Call, Step } from "#modules/plan/types.js"
import { spanId, traceId, traceparent } from "#modules/signals/trace.js"
import { historyTable, laterTable } from "#modules/stores/service.js"
import type { Row, Transaction } from "#modules/stores/types.js"
import { draft, type Draft } from "./internal/draft.js"
import { observed, type Engine, type Result } from "./engine.js"
import { perform, stayedAllowed, visible, type Moved, type Refused } from "./perform.js"
import type { Trail } from "./internal/trail.js"
import type { Ending, OutsideCall } from "./work.js"

/** How long to wait before checking again, each time an answer is missing. Then it counts as lost. */
const pauses = [5_000, 30_000, 120_000, 600_000, 3_600_000]
/** Extra time before another worker may take over a call this one is making. */
const grace = 5_000
const minute = 60_000

/** An outside call that one worker has taken on. */
export type Job = {
  readonly id: string
  readonly name: string
  /** "neither" is for a call that may have been sent, that nobody wants any more, and that can't be looked up. */
  readonly how: "send" | "look" | "neither"
  readonly tries: number
  readonly within: number
  readonly sends: Row
  readonly scope: string
  readonly trace: string
  readonly parent: string | null
}
export type Taken = { readonly found: boolean; readonly job?: Job; readonly deadline?: Row }

/** Do everything that is due: outside calls and deadlines. Gives back how many it dealt with. */
export async function doDue(engine: Engine): Promise<number> {
  let count = 0
  for (;;) {
    const taken = await take(engine)
    if (!taken.found) return count
    if (taken.job) await finish(engine, taken.job, await makeCall(engine, taken.job))
    if (taken.deadline) await timeUp(engine, taken.deadline)
    count += 1
  }
}

/** Take the next thing that is due, for the caller to deal with. Something nobody wants any more is just dropped. */
export function take({ store, clock, plan }: Pick<Engine, "store" | "clock" | "plan">): Promise<Taken> {
  const now = clock()
  return store.transaction(async (tx) => {
    const [row] = await tx.find(laterTable, { match: {}, until: ["at", now], order: ["at", "oldest"], limit: 1 })
    if (!row) return { found: false }
    if (row["kind"] !== "deadline") return { found: true, ...(await reserve(plan, tx, row, now)) }
    // Put it back a little later first. If making the move breaks, it is tried again, not lost.
    await tx.put(laterTable, { ...row, at: now + minute })
    return { found: true, deadline: row }
  })
}

/** Mark the call as taken before making it. If this worker dies, the next one knows it may have been sent. */
async function reserve(plan: Engine["plan"], tx: Transaction, row: Row, now: number): Promise<{ job?: Job }> {
  const call = plan.calls.get(String(row["name"]))
  const subject = await tx.get(String(row["thing"]), String(row["subject"]))
  const tries = Number(row["tries"])
  // Even after cancellation, look up what happened to a call that may have been sent.
  const look = tries > 0 && call?.outside.ifUnsure === "look"
  const wanted = call && subject && !look && (await stayedAllowed(tx, call.worked, subject, Number(row["visit"])))
  if (!call || !subject || (tries === 0 && !wanted)) {
    await tx.remove(laterTable, row.id)
    return {}
  }
  const { within, sends, record } = call.outside
  await tx.put(laterTable, { ...row, tries: tries + 1, at: now + within + grace })
  const job: Job = {
    id: row.id,
    name: call.name,
    how: look ? "look" : wanted ? "send" : "neither",
    tries: tries + 1,
    within,
    sends: visible(record, subject, [...sends]),
    scope: String(row["scope"]),
    trace: String(row["trace"]),
    parent: typeof row["parent"] === "string" ? row["parent"] : null,
  }
  return { job }
}

export type Made = { readonly ending: Ending; readonly span: string; readonly bug?: unknown }

/** Talk to the outside world. Whatever goes wrong here becomes "no answer", never a guess. */
export async function makeCall(engine: Engine, job: Job): Promise<Made> {
  const span = spanId()
  if (job.how === "neither") return { ending: { ending: "noAnswer" }, span }
  const [thing = "", key = ""] = job.name.split(".")
  const adapter = Object(engine.work[thing]?.[key])
  const { id, state: _, ...fields } = job.sends
  const time = limit(job.within)
  const call: OutsideCall = {
    sends: job.how === "send" ? { ...fields, id } : { id },
    key: job.id,
    signal: time.signal,
    traceparent: traceparent(job.trace, span),
  }
  const attempt = await ok(async (): Promise<Made> => {
    const code: unknown = Reflect.get(adapter, job.how)
    if (typeof code !== "function") throw new TypeError(`${job.name} has no code to ${job.how}`)
    const ending: unknown = await Promise.race([Reflect.apply(code, adapter, [call]), time.up])
    return { ending: isEnding(ending) ? ending : { ending: "noAnswer" }, span }
  })
  time.stop()
  return attempt.ok ? attempt.value : { ending: { ending: "noAnswer" }, span, bug: attempt.error }
}

function limit(ms: number) {
  const controller = new AbortController()
  let stop = () => {}
  const up = new Promise<Ending>((resolve) => {
    const timer = setTimeout(() => {
      controller.abort()
      resolve({ ending: "noAnswer" })
    }, ms)
    stop = () => clearTimeout(timer)
  })
  return { signal: controller.signal, up, stop: () => stop() }
}

function isEnding(raw: unknown): raw is Ending {
  const ending: unknown = Reflect.get(Object(raw), "ending")
  return ending === "worked" || ending === "refused" || ending === "noAnswer"
}

/** Turn how a call ended into the move the plan gives it. */
export async function finish(engine: Engine, job: Job, made: Made): Promise<void> {
  const call = engine.plan.calls.get(job.name)
  if (!call) return
  if (made.bug !== undefined) engine.onBroken(made.bug, job.name)
  const actor: Actor = { id: "system", roles: [], scope: job.scope }
  const about = {
    kind: "outside",
    name: job.name,
    thing: call.thing,
    id: job.sends.id,
    request: job.id,
    could: false,
    tries: job.tries,
    actor,
  } as const
  await observed(
    engine,
    about,
    { trace: job.trace, parent: job.parent },
    (trail, span) => land(engine, call, job, made, actor, trail, span),
    () => undefined,
  )
}

async function land(
  engine: Engine,
  call: Call,
  job: Job,
  { ending }: Made,
  actor: Actor,
  trail: Trail,
  span: string,
) {
  const { outside } = call
  const gives = ending.ending === "worked" ? parse(outside.gives, ending.gives) : null
  if (gives && !gives.ok)
    engine.onBroken(new TypeError(`${job.name} gave back something the plan doesn't describe`), job.name)
  const answer = ending.ending === "worked" && !gives?.ok ? "noAnswer" : ending.ending
  const waited = answer === "noAnswer" && job.how !== "neither" ? pauses[job.tries - 1] : undefined
  const logged = gives?.ok ? loggedOnly(outside.gives, gives.value) : {}

  return engine.store.transaction(async (tx) => {
    const changes = draft(tx)
    const row = await changes.get(laterTable, job.id)
    // Only the worker that last took the call can finish it or set the next wait.
    if (!row || row["tries"] !== job.tries) {
      const outcome = waited === undefined ? answer : "unsure"
      return { value: undefined, result: { outcome, group: "outside", repeat: true, logged } satisfies Result }
    }
    if (waited !== undefined) {
      await changes.put(laterTable, { ...row, at: engine.clock() + waited })
      await changes.save()
      return { value: undefined, result: { outcome: "unsure", group: "outside", logged } satisfies Result }
    }
    await changes.remove(laterTable, job.id)
    const step = answer === "worked" ? call.worked : answer === "refused" ? call.refused : call.noAnswer
    const given = { ...(gives?.ok && gives.value), ...(ending.ending === "refused" && { why: ending.why }) }
    const done = await causedMove(engine, step, job.sends.id, given, {
      because: job.name,
      sinceVisit: Number(row["visit"]),
      actor,
      changes,
      trail,
      span,
    })
    if (!done.ok) await keepLateAnswer(engine, call, job, answer, given, changes)
    await save(changes, trail, span)
    const group = answer === "worked" && done.ok ? "done" : "outside"
    return { value: undefined, result: { ...caused(step, done), outcome: answer, group, logged } satisfies Result }
  })
}

/** The thing moved on before the answer came. Nothing moves, but what happened outside is still written down. */
async function keepLateAnswer(
  { clock, ids }: Engine,
  call: Call,
  job: Job,
  answer: string,
  given: object,
  changes: Draft,
) {
  const row = await changes.get(call.thing, job.sends.id)
  const state = String(row?.["state"] ?? "gone")
  const version = Number(row?.["version"] ?? 0) + 1
  if (row) await changes.put(call.thing, { ...row, version })
  await changes.put(historyTable, {
    id: ids(),
    scope: job.scope,
    at: clock(),
    by: "system",
    operation: job.name,
    thing: call.thing,
    subject: job.sends.id,
    from: state,
    to: state,
    event: answer,
    because: "it moved on first",
    changed: given,
    version,
    trace: job.trace,
    request: null,
    terms: null,
  })
}

function save(changes: Draft, trail: Trail, span: string) {
  return trail.time("save", "client", span, changes.save, () => "done")
}

type Cause = { because: string; sinceVisit?: number; actor: Actor; changes: Draft; trail: Trail; span: string }

/** Make a move nobody asked for. If it is refused, nothing it did is kept, but the job is still over. */
async function causedMove(
  engine: Engine,
  step: Step,
  id: string,
  given: object,
  cause: Cause,
): Promise<Moved | Refused> {
  const { plan, ids, work, clock } = engine
  const { because, sinceVisit, actor, changes, trail, span } = cause
  const input = Object.fromEntries(
    Object.keys(step.operation.input).map((name) => [name, Reflect.get(given, name) ?? null]),
  )
  const attempt = draft(changes)
  const setting = { plan, draft: attempt, actor, now: clock(), ids, work, trail }
  const done = await trail.time(
    step.name,
    "internal",
    span,
    (inner) => perform(setting, { step, id, input, because, sinceVisit }, inner),
    (result) => (result.ok ? "done" : result.error.tag),
  )
  if (done.ok) await attempt.save()
  return done
}

function caused(step: Step, done: Moved | Refused): Partial<Result> {
  if (!done.ok) return { from: done.from ?? null, because: `${step.name}: ${done.error.tag}`, in: step.name }
  return { from: done.from, to: done.to, event: step.operation.emits.tag, then: [step.name, ...done.then] }
}

/** A thing has been in one state too long. If it has moved on since, there is nothing to do. */
export async function timeUp(engine: Engine, row: Row): Promise<void> {
  const step = engine.plan.steps.get(String(row["name"]))
  const id = String(row["subject"])
  const thing = String(row["thing"])
  const waiting = await engine.store.transaction(async (tx) => {
    const subject = await tx.get(thing, id)
    if (step && subject?.["visit"] === row["visit"]) return true
    await tx.remove(laterTable, row.id)
    return false
  })
  if (!waiting || !step) return
  const actor: Actor = { id: "system", roles: [], scope: String(row["scope"]) }
  const about = {
    kind: "deadline",
    name: step.name,
    thing,
    id,
    request: null,
    could: false,
    tries: 1,
    actor,
  } as const
  await observed(
    engine,
    about,
    { trace: traceId(), parent: null },
    (trail, span) =>
      engine.store.transaction(async (tx) => {
        const changes = draft(tx)
        const still = await changes.get(laterTable, row.id)
        const subject = await changes.get(thing, id)
        await changes.remove(laterTable, row.id)
        if (!still || subject?.["visit"] !== row["visit"]) {
          await changes.save()
          return { value: undefined, result: { outcome: "WrongState", because: "it moved on first" } }
        }
        const done = await causedMove(
          engine,
          step,
          id,
          {},
          { because: `time ran out in ${String(subject?.["state"])}`, actor, changes, trail, span },
        )
        await save(changes, trail, span)
        const { then = [], ...result } = caused(step, done)
        return {
          value: undefined,
          result: { ...result, then: then.slice(1), outcome: done.ok ? "done" : done.error.tag },
        }
      }),
    () => undefined,
  )
}
