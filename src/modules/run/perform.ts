import { loggedOnly, parse, type Fields } from "#modules/language/fields.js"
import type { Source } from "#modules/language/operation.js"
import type { RecordOf } from "#modules/language/types.js"
import type { Actor, Role } from "#modules/language/role.js"
import type { Refusal } from "#modules/language/error.js"
import type { Layout, Next, Step } from "#modules/plan/types.js"
import { historyTable, laterTable } from "#modules/stores/service.js"
import type { Row, Transaction } from "#modules/stores/types.js"
import type { AnyError } from "./types.js"
import type { Draft } from "./internal/draft.js"
import type { Trail } from "./internal/trail.js"

export type HandWritten = { readonly [thing: string]: { readonly [name: string]: unknown } | undefined }
export type Setting = {
  readonly plan: Layout
  readonly draft: Draft
  readonly actor: Actor
  readonly now: number
  readonly ids: () => string
  readonly work: HandWritten
  readonly trail: Trail
}
export type Request = { readonly key: string; readonly terms: string }
type Asked = {
  readonly step: Step
  readonly id: string | null
  readonly input: Readonly<Record<string, unknown>>
  /** What set this off, when nobody asked for it directly. */
  readonly because: string | null
  readonly request?: Request | null
  /** For an outside answer, the state visit when its call was scheduled. */
  readonly sinceVisit?: number | undefined
}

export type Moved = {
  readonly ok: true
  readonly row: Row
  readonly from: string
  readonly to: string
  readonly then: readonly string[]
  readonly logged: Readonly<Record<string, unknown>>
}
export type Refused = {
  readonly ok: false
  readonly error: AnyError
  readonly from?: string
  readonly because?: string
  readonly logged?: Readonly<Record<string, unknown>>
}

/**
 * Make one move. Every operation goes through here, in this order, whoever or whatever caused it:
 * find it, is it theirs, does the state allow it, do the rules allow it, work out the new values,
 * record it, then everything it sets off.
 */
export async function perform(setting: Setting, asked: Asked, span: string): Promise<Moved | Refused> {
  const { draft, actor, now, plan } = setting
  const { step, input, because } = asked
  const { operation, thing } = step
  const { record } = operation

  const before = operation.creates ? null : await load(setting, thing, asked.id)
  if (!operation.creates && !before) return no({ tag: "NotFound", thing, id: asked.id ?? "" })
  const from = before ? String(before["state"]) : "new"
  if (because !== null && !allowed(operation.who, actor, true))
    return no({ tag: "NotAllowed", needs: names(operation.who) }, from)
  if (before && !isTheirs(operation.who, actor, because !== null, before))
    return { ...no({ tag: "NotFound", thing, id: before.id }, from), because: "not theirs" }
  const to = step.arrows.get(from)
  if (
    to === undefined ||
    (before && asked.sinceVisit !== undefined && !(await stayedAllowed(draft, step, before, asked.sinceVisit)))
  )
    return no(
      { tag: "WrongState", state: from, allows: Object.keys(plan.things.get(thing)?.states[from] ?? {}) },
      from,
    )

  const seen = { input, actor, now, ...(before && { [record.name]: visible(record, before) }) }
  for (const refusal of operation.refuse) {
    const details = askRule(refusal, seen)
    if (details) {
      const logged = loggedOnly(refusal.error.fields, details)
      return { ...no({ tag: refusal.error.tag, ...details }, from), logged }
    }
  }

  const id = before?.id ?? setting.ids()
  const changed = workOut(setting, step, { ...seen, id })
  const blank = Object.fromEntries(Object.keys(record.fields).map((name) => [name, null]))
  const entered = from !== to
  const row: Row = {
    ...(before ?? { ...blank, scope: actor.scope ?? "", version: 0, visit: 0, since: now }),
    ...changed,
    id,
    state: to,
    version: Number(before?.["version"] ?? 0) + 1,
    visit: Number(before?.["visit"] ?? 0) + (entered ? 1 : 0),
    since: entered ? now : (before?.["since"] ?? now),
  }
  const clash = await sharedValue(setting, record, thing, changed, id)
  if (clash) return no({ tag: "Taken", field: clash }, from)
  await draft.put(thing, row)
  await remember(setting, asked, { id, from, to, changed, version: row["version"] })
  await schedule(setting, step, row, entered, span)

  const then: string[] = []
  for (const next of step.then) {
    const result = await setOff(setting, next, step, row, span)
    if (!result.ok) return { ...result, from }
    then.push(...result.then)
  }
  return { ok: true, row, from, to, then, logged: loggedOnly(record.fields, changed) }
}

function no(error: Refused["error"], from?: string): Refused {
  return { ok: false, error, ...(from !== undefined && { from }) }
}

/** A call can span several states, but returning to one can't revive a cancelled call. */
export async function stayedAllowed(tx: Transaction, step: Step, subject: Row, sinceVisit: number) {
  if (!step.arrows.has(String(subject["state"]))) return false
  // The move was allowed when scheduled and is allowed now. Only intervening states can rule it out.
  let between = Number(subject["visit"]) - sinceVisit - 1
  if (between <= 0) return true
  if (step.arrows.size === 1) return false
  const match = { thing: step.thing, subject: subject.id, scope: subject["scope"] }
  let version = Number(subject["version"])
  while (between > 0) {
    const entries = await tx.find(historyTable, {
      match,
      order: ["version", "newest"],
      until: ["version", version],
      limit: 100,
    })
    if (!entries.length) return false
    // Every entry gets a version, but only a change of state counts as a visit.
    for (const entry of entries) {
      version = Number(entry["version"]) - 1
      if (entry["from"] === entry["to"]) continue
      if (!step.arrows.has(String(entry["from"]))) return false
      if (--between === 0) return true
    }
  }
  return false
}

async function load({ draft, actor }: Setting, thing: string, id: string | null) {
  const row = id === null ? null : await draft.get(thing, id)
  return row && row["scope"] === (actor.scope ?? "") ? row : null
}

/** A role somebody holds. `system` only counts when an event, a deadline or an answer caused this. */
export function allowed(who: readonly Role[], actor: Actor, caused: boolean): boolean {
  return who.some((role) => holds(role, actor, caused))
}

function holds({ role }: Role, actor: Actor, caused: boolean) {
  return role === "system" ? caused : actor.roles.includes(role)
}

export function isTheirs(who: readonly Role[], actor: Actor, caused: boolean, row: Row): boolean {
  return who.some((role) => holds(role, actor, caused) && (role.field === null || row[role.field] === actor.id))
}

export function names(who: readonly Role[]): string[] {
  return who.map(({ role }) => role)
}

/** The thing as the plan describes it, without the columns the library keeps for itself. */
export function visible(
  record: RecordOf,
  row: Row,
  only = Object.keys(record.fields),
): Row & { readonly state: unknown } {
  return { id: row.id, state: row["state"], ...Object.fromEntries(only.map((name) => [name, row[name] ?? null])) }
}

function askRule(refusal: Refusal, seen: object): false | Readonly<Record<string, unknown>> {
  const { rule, error }: { rule: (seen: never) => unknown; error: Refusal["error"] } = refusal
  const details: unknown = Reflect.apply(rule, undefined, [seen])
  if (details === false) return false
  return checked(error.fields, details, `the rule for ${error.tag}`)
}

/** Work out each new value from where the plan says it comes from. */
function workOut(
  { work }: Setting,
  step: Step,
  seen: Readonly<Record<string, unknown>> & { actor: Actor; now: number },
) {
  const { operation, thing, move, name } = step
  const byHand = Object.keys(operation.sets).filter((field) => operation.sets[field] === "work")
  const written = byHand.length ? run(work[thing]?.[move], seen, name) : {}
  const fields = Object.fromEntries(byHand.map((field) => [field, operation.record.fields[field]]).filter(isField))
  const made = checked(fields, written, `the code for ${name}`)
  return Object.fromEntries(
    Object.entries(operation.sets).map(([field, source]) => [field, valueFrom(source, field, seen, made)]),
  )
}

function isField(entry: (string | Fields[string] | undefined)[]): entry is [string, Fields[string]] {
  return entry[1] !== undefined
}

function run(code: unknown, seen: object, name: string): unknown {
  if (typeof code !== "function") throw new TypeError(`${name} has no code`)
  const made: unknown = Reflect.apply(code, undefined, [seen])
  if (made instanceof Promise)
    throw new TypeError(`The code for ${name} can't wait for anything. Use outside() for that`)
  return made
}

function valueFrom(
  source: Source,
  field: string,
  seen: Readonly<Record<string, unknown>> & { actor: Actor; now: number },
  made: object,
) {
  if (typeof source === "object") return source.fixed
  if (source === "actor") return seen.actor.id
  if (source === "now") return seen.now
  const from: unknown = source === "input" ? seen["input"] : made
  return Reflect.get(Object(from), field) ?? null
}

/** Code and rules have to give back exactly what the plan says. Anything else is a bug. */
export function checked(fields: Fields, given: unknown, who: string): Record<string, unknown> {
  const parsed = parse(fields, given)
  if (parsed.ok) return parsed.value
  throw new TypeError(
    `${who} gave the wrong thing: ${parsed.problems.map((one) => `${one.field} needs ${one.needs}`).join("; ")}`,
  )
}

async function sharedValue(
  setting: Setting,
  record: RecordOf,
  thing: string,
  changed: Record<string, unknown>,
  id: string,
) {
  for (const [field, value] of Object.entries(changed)) {
    if (!record.fields[field]?.unique || value === null) continue
    const match = { scope: setting.actor.scope ?? "", [field]: value }
    const [other, another] = await setting.draft.find(thing, { match, order: ["since", "oldest"], limit: 2 })
    if ((other && other.id !== id) || another) return field
  }
  return null
}

type Change = { id: string; from: string; to: string; changed: Record<string, unknown>; version: unknown }

/** The permanent record that it happened, saved together with the change itself. */
async function remember({ draft, ids, actor, now, trail }: Setting, asked: Asked, change: Change) {
  const { step, because, request } = asked
  await draft.put(historyTable, {
    id: ids(),
    scope: actor.scope ?? "",
    at: now,
    by: actor.id,
    operation: step.name,
    thing: step.thing,
    subject: change.id,
    from: change.from,
    to: change.to,
    event: step.operation.emits.tag,
    because,
    changed: change.changed,
    version: change.version,
    trace: trail.trace,
    request: request?.key ?? null,
    terms: request?.terms ?? null,
  })
}

/** Outside calls and deadlines are saved with the change, so a crash can't lose them. */
async function schedule(setting: Setting, step: Step, row: Row, entered: boolean, span: string) {
  const { plan, draft, ids, now, trail } = setting
  const common = {
    thing: step.thing,
    subject: row.id,
    scope: row["scope"],
    visit: row["visit"],
    tries: 0,
    trace: trail.trace,
    parent: span,
  }
  for (const call of plan.calls.values())
    if (call.thing === step.thing && call.outside.after === step.operation.emits)
      await draft.put(laterTable, { ...common, id: ids(), kind: "outside", name: call.name, at: now })
  if (!entered) return
  for (const timeout of plan.timeouts)
    if (timeout.thing === step.thing && timeout.state === row["state"])
      await draft.put(laterTable, {
        ...common,
        id: ids(),
        kind: "deadline",
        name: timeout.step.name,
        at: now + timeout.after,
      })
}

async function setOff(
  setting: Setting,
  next: Next,
  cause: Step,
  row: Row,
  parent: string,
): Promise<Refused | { ok: true; then: string[] }> {
  const { step, link, field } = next
  const { event } = link
  const payload = { ...visible(event.record, row, [...event.carries]), [event.record.name]: row.id }
  const input = Object.fromEntries(
    Object.keys(step.operation.input).map((name) => [name, Reflect.get(payload, name) ?? null]),
  )
  const targets = await targetsOf(setting, next, row, payload)
  const then: string[] = []
  for (const id of targets) {
    const asked = { step, id, input, because: cause.name }
    const result = await setting.trail.time(
      step.name,
      "internal",
      parent,
      (span) => perform(setting, asked, span),
      (done) => (done.ok ? "done" : done.error.tag),
    )
    if (!result.ok) return { ...result, error: { ...result.error, in: result.error.in ?? step.name } }
    then.push(step.name, ...result.then)
  }
  return { ok: true, then }

  async function targetsOf(
    { draft }: Setting,
    { step }: Next,
    row: Row,
    payload: object,
  ): Promise<(string | null)[]> {
    if (step.operation.creates) return [null]
    if (!link.each) {
      const id: unknown = field === null ? row.id : Reflect.get(payload, field)
      return typeof id === "string" ? [id] : []
    }
    const match = {
      scope: row["scope"],
      ...(field !== null && { [field]: row.id }),
      state: [...step.arrows.keys()],
    }
    const rows = await draft.find(step.thing, { match, order: ["since", "oldest"], limit: everyRow })
    return rows.map(({ id }) => id)
  }
}

const everyRow = 10_000
