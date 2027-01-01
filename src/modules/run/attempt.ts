import { isRecord, loggedOnly, parse, type Fields } from "#modules/language/fields.js"
import type { Actor } from "#modules/language/role.js"
import type { Reading, Step } from "#modules/plan/types.js"
import { fromTraceparent, traceId } from "#modules/signals/trace.js"
import { historyTable } from "#modules/stores/service.js"
import type { Row, Search } from "#modules/stores/types.js"
import type { AnyError, Answer } from "./types.js"
import { draft, type Draft } from "./internal/draft.js"
import { observed, type Engine, type Result } from "./engine.js"
import { allowed, checked, isTheirs, names, perform, visible, type Request } from "./perform.js"
import type { Trail } from "./internal/trail.js"

/** One person asking for one thing, from any entrance: your code, HTTP, the command line or an agent. */
export type Ask = {
  readonly name: string
  readonly actor: Actor
  readonly id?: string | null
  readonly input?: unknown
  readonly request?: string | null
  readonly could?: boolean
  readonly traceparent?: string | null
}
type Ended = { value: Answer; result: Result }

export function ask(engine: Engine, asked: Ask): Promise<Answer> {
  const { name, actor } = asked
  const step = engine.plan.steps.get(name)
  const reading = engine.plan.reads.get(name)
  const { trace, parent } = fromTraceparent(asked.traceparent) ?? { trace: traceId(), parent: null }
  const about = {
    kind: reading ? "read" : "operation",
    name: step || reading ? name : "unknown",
    thing: step?.thing ?? reading?.thing ?? "",
    id: asked.id ?? null,
    request: asked.request ?? null,
    could: asked.could ?? false,
    tries: 1,
    actor,
  } as const
  return observed<Answer>(
    engine,
    about,
    { trace, parent },
    async (trail, span) => {
      if (step) return operate(engine, step, asked, trail, span)
      if (reading) return look(engine, reading, asked)
      return failed({
        tag: "BadInput",
        problems: [{ field: "operation", needs: "to be one that is in the plan" }],
      })
    },
    () => ({ ok: false, error: { tag: "Broken", trace } }),
  )
}

function failed(error: AnyError, more: Partial<Result> = {}): Ended {
  return { value: { ok: false, error }, result: { outcome: error.tag, in: error.in ?? null, ...more } }
}

type Admitted =
  | { ok: true; input: Record<string, unknown>; logged: Record<string, unknown> }
  | { ok: false; ended: Ended }

/** Who is asking comes before what they sent, so a stranger learns nothing about the input. */
function admit(who: Step["operation"]["who"], fields: Fields, { actor, input }: Ask): Admitted {
  if (!allowed(who, actor, false)) return { ok: false, ended: failed({ tag: "NotAllowed", needs: names(who) }) }
  const parsed = parse(fields, input)
  if (parsed.ok) return { ok: true, input: parsed.value, logged: loggedOnly(fields, parsed.value) }
  return { ok: false, ended: failed({ tag: "BadInput", problems: parsed.problems }) }
}

async function operate(engine: Engine, step: Step, asked: Ask, trail: Trail, span: string): Promise<Ended> {
  const { operation } = step
  const { actor, could = false } = asked
  const admitted = admit(operation.who, operation.input, asked)
  if (!admitted.ok) return admitted.ended
  const { input, logged } = admitted
  const request = asked.request ? await requestFor(asked, input) : null

  return engine.store.transaction(async (tx) => {
    const changes = draft(tx)
    const earlier = request && (await findRequest(changes, request))
    if (earlier) return again(changes, step, earlier, request, actor)
    const { plan, clock, ids, work } = engine
    const setting = { plan, draft: changes, actor, now: clock(), ids, work, trail }
    const done = await perform(setting, { step, id: asked.id ?? null, input, because: null, request }, span)
    if (!done.ok) {
      const { error, from = null, because = null } = done
      return failed(error, { from, because, logged: { ...logged, ...done.logged } })
    }
    if (!could) await trail.time("save", "client", span, changes.save, () => "done")
    const { row, from, to, then } = done
    return {
      value: { ok: true, ...visible(operation.record, row, [...operation.shows]), repeat: false },
      result: {
        outcome: "done",
        id: row.id,
        from,
        to,
        then,
        event: operation.emits.tag,
        logged: { ...logged, ...done.logged },
      },
    }
  })
}

/** The same person sending the same request again gets the answer to the first one, or RequestRepeated. */
async function again(changes: Draft, step: Step, earlier: Row, request: Request, actor: Actor): Promise<Ended> {
  if (earlier["terms"] !== request.terms) return failed({ tag: "RequestReused" })
  const { operation, thing } = step
  const id = String(earlier["subject"])
  const now = operation.creates ? null : await changes.get(thing, id)
  if (!operation.creates) {
    const missing = { tag: "NotFound", thing, id }
    if (!now || now["scope"] !== (actor.scope ?? "")) return failed(missing)
    // Go by who it named when they asked. Handing something over takes your own name off it.
    const named = operation.who.flatMap(({ field }) => (field === null ? [] : [field]))
    const then = await fieldsAt(changes, earlier, Number(earlier["version"]) - 1, named)
    if (!isTheirs(operation.who, actor, false, { ...then, id })) return failed(missing, { because: "not theirs" })
  }
  const [from, to] = [String(earlier["from"]), String(earlier["to"])]
  if (operation.replay === "refuse") return failed({ tag: "RequestRepeated", id }, { id, from, to, repeat: true })
  const fields =
    now && now["version"] === earlier["version"]
      ? now
      : await fieldsAt(changes, earlier, Number(earlier["version"]), operation.shows)
  const row = { ...fields, id, state: earlier["to"] }
  return {
    value: { ok: true, ...visible(operation.record, row, [...operation.shows]), repeat: true },
    result: { outcome: "done", id, from, to, repeat: true },
  }
}

/** What some fields held at an earlier version. Each one's last change up to then is in the history. */
async function fieldsAt(
  changes: Draft,
  { scope, thing, subject }: Row,
  version: number,
  names: readonly string[],
) {
  const missing = new Set(names)
  const fields: Record<string, unknown> = {}
  function take({ changed, because }: Row) {
    // A late outside answer is recorded in history but never applied to the thing.
    if (because === "it moved on first" || !isRecord(changed)) return
    for (const field of missing)
      if (Object.hasOwn(changed, field)) {
        fields[field] = changed[field]
        missing.delete(field)
      }
  }

  while (missing.size && version > 0) {
    const entries = await changes.find(historyTable, {
      match: { scope, thing, subject },
      until: ["version", version],
      order: ["version", "newest"],
      limit: 100,
    })
    if (!entries.length) break
    for (const entry of entries) {
      take(entry)
      if (!missing.size) return fields
      version = Number(entry["version"]) - 1
    }
  }
  return fields
}

async function findRequest(changes: Draft, { key }: Request) {
  const [found] = await changes.find(historyTable, { match: { request: key }, order: ["at", "oldest"], limit: 1 })
  return found
}

async function requestFor({ name, id, actor, request }: Ask, input: object): Promise<Request> {
  return {
    key: JSON.stringify([actor.scope ?? "", actor.id, request]),
    terms: await digest(JSON.stringify([name, id ?? null, sorted(input)])),
  }
}

async function digest(words: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(words))
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (typeof value !== "object" || value === null) return value
  return Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, inner]) => [key, sorted(inner)])
}

const mostFound = 200

async function look(engine: Engine, { name, thing, read }: Reading, asked: Ask): Promise<Ended> {
  const { actor } = asked
  const admitted = admit(read.who, read.input, asked)
  if (!admitted.ok) return admitted.ended
  const { input, logged } = admitted
  const scope = actor.scope ?? ""
  const only = [...read.shows]

  return engine.store.transaction(async (tx) => {
    if (read.answer === "worked out") {
      const code = engine.work[thing]?.[name.slice(thing.length + 1)]
      if (typeof code !== "function") throw new TypeError(`${name} has no code`)
      const seen = { input, actor, now: engine.clock(), ...finder(tx, scope) }
      const given: unknown = await Reflect.apply(code, undefined, [seen])
      return {
        value: { ok: true, ...checked(read.gives, given, `the code for ${name}`) },
        result: { outcome: "done", logged },
      }
    }
    if (read.answer === "many") {
      const match = { scope, ...whereFor(read.where, input, actor) }
      const rows = await tx.find(thing, { match, order: ["since", "newest"], limit: mostFound })
      return {
        value: { ok: true, found: rows.map((row) => visible(read.record, row, only)) },
        result: { outcome: "done", logged },
      }
    }
    const row = await tx.get(thing, asked.id ?? "")
    const missing = { tag: "NotFound", thing, id: asked.id ?? "" }
    if (!row || row["scope"] !== scope) return failed(missing)
    if (!isTheirs(read.who, actor, false, row)) return failed(missing, { because: "not theirs" })
    return { value: { ok: true, ...visible(read.record, row, only) }, result: { outcome: "done", logged } }
  })
}

function whereFor(where: Reading["read"]["where"], input: Record<string, unknown>, actor: Actor) {
  return Object.fromEntries(
    Object.entries(where).map(([field, wanted]) => {
      if (field === "state") return [field, wanted]
      if (wanted === "actor") return [field, actor.id]
      return [field, wanted === "input" ? input[field] : Reflect.get(Object(wanted), "fixed")]
    }),
  )
}

/** What code that works out a read can use. It can look, and it can't change anything. */
function finder(tx: { get: Draft["get"]; find: Draft["find"] }, scope: string) {
  type Named = { readonly name: string; readonly fields: Fields }
  async function get(record: Named, id: string) {
    const row = await tx.get(record.name, id)
    return row && row["scope"] === scope ? visible(record, row) : null
  }

  async function find(record: Named, where: Search["match"] = {}) {
    const match = { ...where, scope }
    const rows = await tx.find(record.name, { match, order: ["since", "newest"], limit: 10_000 })
    return rows.map((row) => visible(record, row))
  }

  return { get, find }
}
