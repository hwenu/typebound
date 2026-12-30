// What every SQLite has in common: the tables a plan needs, and how to read and write them.
import type { App } from "#modules/language/service.js"
import type { Field } from "#modules/language/fields.js"
import { layout } from "#modules/plan/layout.js"
import { historyTable, laterTable } from "./service.js"
import type { Row, Search, Transaction } from "./types.js"

type Column = "text" | "integer" | "real" | "boolean" | "json"
type Table = {
  readonly name: string
  readonly columns: Readonly<Record<string, Column>>
  readonly indexes: readonly (readonly string[])[]
}
const own = {
  id: "text",
  scope: "text",
  state: "text",
  version: "integer",
  visit: "integer",
  since: "integer",
} as const
const history: Table = {
  name: historyTable,
  columns: {
    id: "text",
    scope: "text",
    at: "integer",
    by: "text",
    operation: "text",
    thing: "text",
    subject: "text",
    from: "text",
    to: "text",
    event: "text",
    because: "text",
    changed: "json",
    version: "integer",
    trace: "text",
    request: "text",
    terms: "text",
  },
  indexes: [["request"], ["thing", "subject"]],
}
const later: Table = {
  name: laterTable,
  columns: {
    id: "text",
    scope: "text",
    at: "integer",
    kind: "text",
    name: "text",
    thing: "text",
    subject: "text",
    visit: "integer",
    tries: "integer",
    trace: "text",
    parent: "text",
  },
  indexes: [["at"]],
}

/** Run one statement and give back its rows. Every SQLite that can answer straight away fits this. */
export type Sql = (statement: string, ...values: Value[]) => readonly Record<string, unknown>[]
type Value = string | number | null

/** Make the tables a plan needs, check the rows already in them, and give back how to read and write them. */
export function tablesFor(app: App, sql: Sql): Transaction {
  const things = [...layout(app).things].map(([name, { record, states }]) => ({
    table: tableFor(name, record.fields),
    record,
    states,
  }))
  const tables = new Map([history, later, ...things.map(({ table }) => table)].map((table) => [table.name, table]))
  for (const table of tables.values()) prepare(sql, table)
  for (const { table, record, states } of things) checkOldRows(sql, table, record.fields, Object.keys(states))
  return transactionOn(sql, tables)
}

function tableFor(name: string, fields: { readonly [name: string]: Field }): Table {
  const kept = Object.entries(fields)
  const looked = kept
    .filter(([, field]) => ["id", "person"].includes(field.kind) || field.unique)
    .map(([field]) => ["scope", field])
  return {
    name,
    columns: { ...own, ...Object.fromEntries(kept.map(([field, about]) => [field, columnFor(about)])) },
    indexes: [["scope", "state"], ...looked],
  }
}

function columnFor({ kind }: Field): Column {
  if (kind === "list" || kind === "group") return "json"
  if (kind === "number") return "real"
  if (kind === "integer" || kind === "time") return "integer"
  return kind === "boolean" ? "boolean" : "text"
}

function prepare(sql: Sql, { name, columns, indexes }: Table) {
  const typed = (column: string) =>
    `${quoted(column)} ${sqlType(columns[column])}${column === "id" ? " primary key" : ""}`
  sql(`create table if not exists ${quoted(name)} (${Object.keys(columns).map(typed).join(", ")}) strict`)
  const there = new Set(sql(`select name from pragma_table_info(?)`, name).map((row) => row["name"]))
  for (const column of Object.keys(columns))
    if (!there.has(column)) sql(`alter table ${quoted(name)} add column ${typed(column)}`)
  for (const index of indexes)
    sql(
      `create index if not exists ${quoted([name, ...index].join("_"))} on ${quoted(name)} (${index.map(quoted).join(", ")})`,
    )
}

/** A plan can change after rows were saved. Say so at the start, not when somebody trips over one. */
function checkOldRows(
  sql: Sql,
  { name }: Table,
  fields: { readonly [name: string]: Field },
  states: readonly string[],
) {
  const wrong: string[] = []
  for (const row of sql(`select state, count(*) as many from ${quoted(name)} group by state`))
    if (!states.includes(String(row["state"])))
      wrong.push(`${row["many"]} saved as ${row["state"]}, which isn't a state any more`)
  for (const [field, { optional }] of Object.entries(fields)) {
    if (optional) continue
    const [row] = sql(`select count(*) as many from ${quoted(name)} where ${quoted(field)} is null`)
    if (row?.["many"]) wrong.push(`${row["many"]} saved without ${field}, which can't be empty`)
  }
  if (wrong.length) throw new OldRows(name, wrong)
}

/** The database holds things the plan no longer allows. Change the rows or the plan first. */
export class OldRows extends Error {
  override readonly name = "OldRows"
  constructor(thing: string, wrong: readonly string[]) {
    super(`The saved ${thing} rows don't fit the plan: ${wrong.join("; ")}.`)
  }
}

function transactionOn(sql: Sql, tables: ReadonlyMap<string, Table>): Transaction {
  function known(name: string) {
    const table = tables.get(name)
    if (!table) throw new TypeError(`There is no table for ${name}`)
    return table
  }

  function find(name: string, { match, until, order: [sort, direction], limit }: Search) {
    const table = known(name)
    const values: Value[] = []
    const tests = Object.entries(match).map(([field, wanted]) => {
      const options: unknown[] = Array.isArray(wanted) ? wanted : [wanted]
      values.push(...options.map((option) => toSql(table.columns[field], option)))
      return `(${options.map(() => `${quoted(field)} is ?`).join(" or ") || "false"})`
    })
    if (until) {
      tests.push(`${quoted(until[0])} <= ?`)
      values.push(until[1])
    }
    const way = direction === "oldest" ? "asc" : "desc"
    const where = tests.length ? ` where ${tests.join(" and ")}` : ""
    const statement = `select * from ${quoted(name)}${where} order by ${quoted(sort)} ${way}, id ${way} limit ?`
    return sql(statement, ...values, limit).map((row) => fromSql(table, row))
  }

  return {
    find: async (name, search) => find(name, search),
    get: async (name, id) => {
      const [row] = sql(`select * from ${quoted(name)} where id = ?`, id)
      return row ? fromSql(known(name), row) : null
    },
    put: async (name, row) => {
      const { columns } = known(name)
      const names = Object.keys(columns)
      const statement = `insert or replace into ${quoted(name)} (${names.map(quoted).join(", ")}) values (${names.map(() => "?").join(", ")})`
      sql(statement, ...names.map((column) => toSql(columns[column], row[column])))
    },
    remove: async (name, id) => void sql(`delete from ${quoted(name)} where id = ?`, id),
  }
}

function quoted(name: string) {
  return `"${name.replaceAll('"', '""')}"`
}

function sqlType(column: Column | undefined) {
  if (column === "json") return "text"
  return column === "boolean" ? "integer" : (column ?? "text")
}

function toSql(column: Column | undefined, value: unknown): Value {
  if (value === null || value === undefined) return null
  if (column === "json") return JSON.stringify(value)
  if (typeof value === "boolean") return value ? 1 : 0
  return typeof value === "number" ? value : String(value)
}

function fromSql({ columns }: Table, row: Record<string, unknown>): Row {
  const values = Object.entries(columns).map(([name, column]) => {
    const value = row[name]
    if (value === null || value === undefined) return [name, null]
    if (column === "json") return [name, JSON.parse(String(value))]
    return [name, column === "boolean" ? value === 1 : value]
  })
  return { ...Object.fromEntries(values), id: String(row["id"]) }
}
