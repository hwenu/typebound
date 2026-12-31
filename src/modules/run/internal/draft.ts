import { matches, ordered } from "#modules/stores/service.js"
import type { Row, Search, Transaction } from "#modules/stores/types.js"

/**
 * Changes waiting to be saved. Everything an operation sets off reads its own unsaved changes,
 * and a refusal anywhere throws the whole draft away. That is what makes it all or nothing.
 */
export type Draft = Transaction & { readonly save: () => Promise<void> }

export function draft(tx: Transaction): Draft {
  const changed = new Map<string, Map<string, Row | null>>()

  function changes(table: string) {
    const found = changed.get(table) ?? new Map<string, Row | null>()
    changed.set(table, found)
    return found
  }

  async function find(table: string, search: Search) {
    const mine = changes(table)
    const saved = await tx.find(table, { ...search, limit: search.limit + mine.size })
    const rows = saved.filter((row) => !mine.has(row.id))
    for (const row of mine.values()) if (row && matches(row, search)) rows.push(row)
    return ordered(rows, search).slice(0, search.limit)
  }

  async function save() {
    for (const [table, rows] of changed)
      for (const [id, row] of rows) await (row ? tx.put(table, row) : tx.remove(table, id))
  }

  return {
    find,
    save,
    get: async (table, id) => (changes(table).has(id) ? (changes(table).get(id) ?? null) : tx.get(table, id)),
    put: async (table, row) => void changes(table).set(row.id, row),
    remove: async (table, id) => void changes(table).set(id, null),
  }
}
