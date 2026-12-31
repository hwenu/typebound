import { ok } from "#modules/result/service.js"
import type { GenericDatabaseReader, GenericDatabaseWriter } from "convex/server"
import type { Layout } from "#modules/plan/types.js"
import { historyTable, laterTable, matches } from "#modules/stores/service.js"
import type { Row, Search, Store, Transaction } from "#modules/stores/types.js"
import { lookedUp } from "../tables.js"

/** Every table a plan makes looks like this to the library. */
type Model = {
  [table: string]: {
    document: any
    fieldPaths: string
    indexes: {
      byKey: ["id", "_creationTime"]
      byScope: ["scope", "since", "_creationTime"]
      byState: ["scope", "state", "since", "_creationTime"]
      byRequest: ["request", "at", "_creationTime"]
      bySubject: ["thing", "subject", "version", "_creationTime"]
      byTime: ["at", "_creationTime"]
      [by: `by_${string}`]: ["scope", string, "since", "_creationTime"]
    }
    searchIndexes: {}
    vectorIndexes: {}
  }
}
type Reader = GenericDatabaseReader<Model>
export type Writes = {
  readonly db: GenericDatabaseWriter<Model>
  /** Come back at this time to do what is due. */
  readonly wake: (at: number) => Promise<unknown>
}
/** A Convex function is already one transaction, so this only has to notice when saving stops half way. */
export type ConvexStore = Store & { readonly halfSaved: () => boolean }

export function storeOn(plan: Layout, db: Reader, writes?: Writes): ConvexStore {
  let started = false
  let failed = false

  async function find(table: string, search: Search): Promise<Row[]> {
    const found: Row[] = []
    for (const query of queriesFor(plan, db, table, search))
      for await (const saved of query) {
        const row = clean(saved)
        if (matches(row, search)) found.push(row)
        if (found.length >= search.limit) break
      }
    return found
  }

  async function saved(table: string, id: string) {
    return db
      .query(table)
      .withIndex("byKey", (q) => q.eq("id", id))
      .unique()
  }

  function writer(): Writes {
    if (!writes) throw new TypeError("A query can't save anything")
    started = true
    return writes
  }

  const tx: Transaction = {
    find,
    async get(table, id) {
      const row = await saved(table, id)
      return row && clean(row)
    },
    async put(table, row) {
      const { db, wake } = writer()
      const old = await saved(table, row.id)
      await (old ? db.replace(old._id, { ...row }) : db.insert(table, { ...row }))
      if (table === laterTable) await wake(Number(row["at"]))
    },
    async remove(table, id) {
      const old = await saved(table, id)
      if (old) await writer().db.delete(old._id)
    },
  }
  return {
    halfSaved: () => started && failed,
    async transaction(work) {
      const result = await ok(() => work(tx))
      if (result.ok) return result.value
      failed = true
      throw result.error
    },
  }
}

function clean({ _id, _creationTime, ...row }: Record<string, unknown>): Row {
  return { ...row, id: String(row["id"]) }
}

/** Use the narrowest index the search allows. Whatever it doesn't cover is checked row by row. */
function queriesFor(plan: Layout, db: Reader, table: string, { match, until, order: [, direction] }: Search) {
  const way = direction === "oldest" ? "asc" : "desc"
  const { scope, state, request, thing, subject } = match
  const query = db.query(table)
  if (table === laterTable) return [query.withIndex("byTime").order(way)]
  if (table === historyTable && request !== undefined)
    return [query.withIndex("byRequest", (q) => q.eq("request", request)).order(way)]
  if (table === historyTable) {
    const history = query.withIndex("bySubject", (q) => {
      const entries = q.eq("thing", thing).eq("subject", subject)
      return until?.[0] === "version" ? entries.lte("version", until[1]) : entries
    })
    return [history.order(way)]
  }
  const fields = plan.things.get(table)?.record.fields ?? {}
  const by = lookedUp(fields).find((field) => typeof match[field] === "string")
  if (by) return [query.withIndex(`by_${by}`, (q) => q.eq("scope", scope).eq(by, match[by])).order(way)]
  if (state === undefined) return [query.withIndex("byScope", (q) => q.eq("scope", scope)).order(way)]
  return [state].flat().map((one) =>
    db
      .query(table)
      .withIndex("byState", (q) => q.eq("scope", scope).eq("state", one))
      .order(way),
  )
}
