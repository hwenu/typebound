import { defineTable, type TableDefinition } from "convex/server"
import { v, type Validator, type VObject } from "convex/values"
import type { App } from "#modules/language/service.js"
import type { Field, Fields } from "#modules/language/fields.js"
import type { RowOf } from "#modules/language/types.js"
import { layout } from "#modules/plan/layout.js"
import { historyTable, laterTable } from "#modules/stores/service.js"

type Own = { readonly scope: string; readonly version: number; readonly visit: number; readonly since: number }
type Table<Row> = TableDefinition<VObject<Row, {}, "required", string>, Indexes>
type Indexes = {
  byKey: ["id", "_creationTime"]
  byState: ["scope", "state", "since", "_creationTime"]
  byScope: ["scope", "since", "_creationTime"]
}
type Kept<A> = A extends App<infer T> ? { [K in keyof T]: Table<RowOf<T[K]["about"]["record"]> & Own> } : never
export type Tables<A> = Kept<A> & {
  [historyTable]: Table<Record<string, unknown>>
  [laterTable]: Table<Record<string, unknown>>
}

/** The database tables a plan needs. Spread them into `defineSchema`, beside any of your own. */
export function tables<const A extends App>(app: A): Tables<A>
export function tables(app: App): object {
  const things = [...layout(app).things].map(([name, { record, states }]) => {
    const { new: _, ...kept } = states
    const state = v.union(...Object.keys(kept).map((state) => v.literal(state)))
    const columns: Record<string, AnyValidator> = { ...own, state, ...validators(record.fields) }
    let table = defineTable(columns)
      .index("byKey", ["id"])
      .index("byState", ["scope", "state", "since"])
      .index("byScope", ["scope", "since"])
    for (const field of lookedUp(record.fields)) table = table.index(`by_${field}`, ["scope", field, "since"])
    return [name, table]
  })
  return { ...Object.fromEntries(things), [historyTable]: history, [laterTable]: later }
}

const own = { id: v.string(), scope: v.string(), version: v.number(), visit: v.number(), since: v.number() }
const orNull = v.union(v.string(), v.null())
const history = defineTable({
  id: v.string(),
  scope: v.string(),
  at: v.number(),
  by: v.string(),
  operation: v.string(),
  thing: v.string(),
  subject: v.string(),
  from: v.string(),
  to: v.string(),
  event: v.string(),
  because: orNull,
  changed: v.any(),
  version: v.number(),
  trace: v.string(),
  request: orNull,
  terms: orNull,
})
  .index("byKey", ["id"])
  .index("byRequest", ["request", "at"])
  .index("bySubject", ["thing", "subject", "version"])
const later = defineTable({
  id: v.string(),
  scope: v.string(),
  at: v.number(),
  kind: v.string(),
  name: v.string(),
  thing: v.string(),
  subject: v.string(),
  visit: v.number(),
  tries: v.number(),
  trace: v.string(),
  parent: orNull,
})
  .index("byKey", ["id"])
  .index("byTime", ["at"])

/** Fields people look things up by, so they get an index each. */
export function lookedUp(fields: Fields): string[] {
  return Object.keys(fields).filter((name) => {
    const { kind, unique } = fields[name] ?? {}
    return kind === "id" || kind === "person" || unique
  })
}

type AnyValidator = Validator<any, "required", any>

function validators(fields: Fields): Record<string, AnyValidator> {
  return Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, validator(field)]))
}

function validator(field: Field): AnyValidator {
  const kept = required(field)
  return field.optional ? v.union(kept, v.null()) : kept
}

function required({ kind, of, fields }: Field): AnyValidator {
  if (kind === "number" || kind === "integer" || kind === "time") return v.number()
  if (kind === "boolean") return v.boolean()
  if (kind === "list") return v.array(of ? validator(of) : v.any())
  return kind === "group" ? v.object(validators(fields ?? {})) : v.string()
}
