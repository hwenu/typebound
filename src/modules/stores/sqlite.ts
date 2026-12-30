import { ok } from "#modules/result/service.js"
import { DatabaseSync } from "node:sqlite"
import type { App } from "#modules/language/service.js"
import { tablesFor } from "./sql.js"
import type { Store, Transaction } from "./types.js"

export { OldRows } from "./sql.js"
export type Sqlite = Store & { readonly database: DatabaseSync; readonly close: () => void }

/** Keep everything in one SQLite file. The tables come from the plan. Needs nothing but Node. */
export function sqlite(app: App, path: string): Sqlite {
  const database = new DatabaseSync(path)
  database.exec("pragma journal_mode = wal; pragma busy_timeout = 5000;")
  const tables = tablesFor(app, (statement, ...values) => database.prepare(statement).all(...values))
  let last: Promise<unknown> = Promise.resolve()

  async function run<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    database.exec("begin immediate")
    const attempt = await ok(async () => {
      const result = await work(tables)
      database.exec("commit")
      return result
    })
    if (attempt.ok) return attempt.value
    if (database.isTransaction) database.exec("rollback")
    throw attempt.error
  }

  return {
    database,
    close: () => database.close(),
    transaction(work) {
      const mine = last.then(() => run(work))
      last = mine.catch(() => undefined)
      return mine
    },
  }
}
