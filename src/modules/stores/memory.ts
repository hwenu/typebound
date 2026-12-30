import { matches, ordered } from "./service.js"
import type { Row, Store, Transaction } from "./types.js"

/** A pretend database for tests and for trying things out. It forgets everything when it stops. */
export type Memory = Store & {
  /** Every row in a table, to look at in a test. */
  readonly rows: (table: string) => readonly Row[]
}

export function memory(): Memory {
  let tables = new Map<string, Map<string, Row>>()
  let last: Promise<unknown> = Promise.resolve()

  async function run<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    const copy = new Map([...tables].map(([name, rows]) => [name, new Map(rows)]))
    const table = (name: string) => {
      const rows = copy.get(name) ?? new Map<string, Row>()
      copy.set(name, rows)
      return rows
    }
    const result = await work({
      get: async (name, id) => structuredClone(table(name).get(id) ?? null),
      find: async (name, search) => {
        const found = [...table(name).values()].filter((row) => matches(row, search))
        return structuredClone(ordered(found, search).slice(0, search.limit))
      },
      put: async (name, row) => void table(name).set(row.id, structuredClone(row)),
      remove: async (name, id) => void table(name).delete(id),
    })
    tables = copy
    return result
  }

  return {
    transaction(work) {
      const mine = last.then(() => run(work))
      last = mine.catch(() => undefined)
      return mine
    },
    rows: (name) => structuredClone([...(tables.get(name)?.values() ?? [])]),
  }
}
