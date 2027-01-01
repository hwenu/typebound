import { layout } from "#modules/plan/layout.js"
import { okSync } from "#modules/result/service.js"
import type { App } from "#modules/language/service.js"
import type { Field } from "#modules/language/fields.js"
import { historyTable, laterTable, matches, ordered } from "./service.js"
import { OldRows } from "./sql.js"
import type { Row, Store, Transaction } from "./types.js"

export { OldRows } from "./sql.js"

export type IndexedDbOptions = {
  /** Custom IndexedDB implementation, e.g. for tests. Defaults to `globalThis.indexedDB`. */
  readonly idb?: IDBFactory
  /** Transaction durability passed to every write commit. Defaults to `"strict"`. */
  readonly durability?: IDBTransactionDurability
}

export type IndexedDb = Store & {
  readonly name: string
  readonly close: () => Promise<void>
}

/** An IndexedDB request, upgrade or commit failed. */
export class IndexedDbError extends Error {
  override readonly name = "IndexedDbError"
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
  }
}

type TableSpec = {
  readonly name: string
  readonly isThing: boolean
  readonly fields: { readonly [name: string]: Field }
  readonly states: readonly string[]
}

/** Keep everything in one browser IndexedDB database. Uses one strict write commit per transaction and Web Locks across tabs when available. */
export function indexeddb(app: App, name: string, options?: IndexedDbOptions): IndexedDb {
  const specs = specsFor(app)
  const tableNames = specs.map((spec) => spec.name)
  const tableSet = new Set(tableNames)
  const durability = options?.durability ?? "strict"
  let opened: IDBDatabase | undefined
  let checked = false
  let closed = false
  let last: Promise<unknown> = Promise.resolve()

  function resolveFactory(): IDBFactory {
    const factory = options?.idb ?? globalThis.indexedDB
    if (!factory) throw new TypeError("IndexedDB is not available in this environment.")
    return factory
  }

  function closeHandle() {
    const current = opened
    opened = undefined
    if (current) current.close()
  }

  async function ensureOpen(): Promise<IDBDatabase> {
    if (closed) throw new TypeError("This IndexedDB store is closed.")
    if (opened && checked) return opened
    const factory = resolveFactory()
    let db = opened ?? (await openDatabase(factory, name))
    const missing = tableNames.filter((table) => !db.objectStoreNames.contains(table))
    if (missing.length > 0) {
      const nextVersion = db.version + 1
      db.close()
      db = await openDatabase(factory, name, nextVersion, (upgrading) => {
        for (const table of missing)
          if (!upgrading.objectStoreNames.contains(table)) upgrading.createObjectStore(table, { keyPath: "id" })
      })
    }
    db.onversionchange = () => {
      if (opened === db) {
        opened = undefined
        checked = false
      }
      db.close()
    }
    if (!checked) {
      const snapshot = await readAll(db, tableNames)
      const check = checkOldRows(specs, snapshot)
      if (!check.ok) {
        db.close()
        throw check.error
      }
      checked = true
    }
    opened = db
    return db
  }

  async function run<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    const db = await ensureOpen()
    const working = await readAll(db, tableNames)
    const puts = new Map<string, Map<string, Row>>()
    const removes = new Map<string, Set<string>>()

    function known(table: string): Map<string, Row> {
      if (!tableSet.has(table)) throw new TypeError(`There is no table for ${table}`)
      const existing = working.get(table)
      if (existing) return existing
      const created = new Map<string, Row>()
      working.set(table, created)
      return created
    }

    const tx: Transaction = {
      get: async (table, id) => structuredClone(known(table).get(id) ?? null),
      find: async (table, search) => {
        const found = [...known(table).values()].filter((row) => matches(row, search))
        return structuredClone(ordered(found, search).slice(0, search.limit))
      },
      put: async (table, row) => {
        const cloned = structuredClone(row)
        known(table).set(cloned.id, cloned)
        removes.get(table)?.delete(cloned.id)
        const tablePuts = puts.get(table) ?? new Map<string, Row>()
        tablePuts.set(cloned.id, cloned)
        puts.set(table, tablePuts)
      },
      remove: async (table, id) => {
        known(table).delete(id)
        puts.get(table)?.delete(id)
        const tableRemoves = removes.get(table) ?? new Set<string>()
        tableRemoves.add(id)
        removes.set(table, tableRemoves)
      },
    }

    const result = await work(tx)
    const touched = [...new Set([...puts.keys(), ...removes.keys()])]
    if (touched.length > 0) await commitWrites(db, touched, puts, removes, durability)
    return result
  }

  async function withCrossTabLock<T>(work: () => Promise<T>): Promise<T> {
    const locks =
      typeof globalThis.navigator === "object" && globalThis.navigator !== null
        ? globalThis.navigator.locks
        : undefined
    if (!locks || typeof locks.request !== "function") return work()
    return locks.request(`typebound:idb:${name}`, { mode: "exclusive" }, work)
  }

  return {
    name,
    transaction(work) {
      if (closed) return Promise.reject(new TypeError("This IndexedDB store is closed."))
      const mine = last.then(() => withCrossTabLock(() => run(work)))
      last = mine.catch(() => undefined)
      return mine
    },
    async close() {
      closed = true
      await last
      closeHandle()
      checked = false
    },
  }
}

function specsFor(app: App): readonly TableSpec[] {
  const things = [...layout(app).things].map(([name, { record, states }]) => ({
    name,
    isThing: true,
    fields: record.fields,
    states: Object.keys(states),
  }))
  return [
    { name: historyTable, isThing: false, fields: {}, states: [] },
    { name: laterTable, isThing: false, fields: {}, states: [] },
    ...things,
  ]
}

function isRow(value: unknown): value is Row {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "id" in value &&
    typeof value.id === "string"
  )
}

function checkOldRows(specs: readonly TableSpec[], snapshot: ReadonlyMap<string, ReadonlyMap<string, Row>>) {
  for (const spec of specs) {
    if (!spec.isThing) continue
    const rows = snapshot.get(spec.name)
    if (!rows || rows.size === 0) continue
    const wrong: string[] = []
    const badStates = new Map<string, number>()
    for (const row of rows.values()) {
      const state = String(row["state"])
      if (!spec.states.includes(state)) badStates.set(state, (badStates.get(state) ?? 0) + 1)
    }
    for (const [state, many] of badStates) wrong.push(`${many} saved as ${state}, which isn't a state any more`)
    for (const [field, { optional }] of Object.entries(spec.fields)) {
      if (optional) continue
      let missing = 0
      for (const row of rows.values()) if (row[field] === null || row[field] === undefined) missing += 1
      if (missing > 0) wrong.push(`${missing} saved without ${field}, which can't be empty`)
    }
    if (wrong.length > 0) return { ok: false, error: new OldRows(spec.name, wrong) } as const
  }
  return { ok: true, value: undefined } as const
}

function openDatabase(
  factory: IDBFactory,
  name: string,
  version?: number,
  upgrade?: (db: IDBDatabase) => void,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = version === undefined ? factory.open(name) : factory.open(name, version)
    request.onupgradeneeded = () => {
      if (upgrade) upgrade(request.result)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () =>
      reject(new IndexedDbError(`Failed to open IndexedDB database "${name}".`, request.error))
    request.onblocked = () =>
      reject(new IndexedDbError(`Opening IndexedDB database "${name}" was blocked by another open connection.`))
  })
}

function readAll(db: IDBDatabase, tableNames: readonly string[]): Promise<Map<string, Map<string, Row>>> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...tableNames], "readonly")
    const out = new Map<string, Map<string, Row>>()
    let failure: unknown = undefined

    for (const table of tableNames) {
      const store = tx.objectStore(table)
      const request = store.getAll()
      const rows = new Map<string, Row>()
      out.set(table, rows)
      request.onsuccess = () => {
        const items: unknown = request.result
        if (!Array.isArray(items)) return
        for (const item of items) if (isRow(item)) rows.set(item.id, item)
      }
      request.onerror = () => {
        failure = request.error
      }
    }

    tx.oncomplete = () => resolve(out)
    tx.onerror = () => reject(new IndexedDbError("Failed to read from IndexedDB.", tx.error ?? failure))
    tx.onabort = () => reject(new IndexedDbError("IndexedDB read transaction aborted.", tx.error ?? failure))
  })
}

function commitWrites(
  db: IDBDatabase,
  touched: readonly string[],
  puts: ReadonlyMap<string, ReadonlyMap<string, Row>>,
  removes: ReadonlyMap<string, ReadonlySet<string>>,
  durability: IDBTransactionDurability,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = okSync(() => {
      const tx = db.transaction([...touched], "readwrite", { durability })
      let failure: unknown = undefined
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(new IndexedDbError("Failed to commit IndexedDB transaction.", tx.error ?? failure))
      tx.onabort = () => reject(new IndexedDbError("IndexedDB write transaction aborted.", tx.error ?? failure))
      for (const table of touched) {
        const store = tx.objectStore(table)
        const tablePuts = puts.get(table)
        if (tablePuts) {
          for (const row of tablePuts.values()) {
            const req = store.put(row)
            req.onerror = () => {
              failure = req.error
            }
          }
        }
        const tableRemoves = removes.get(table)
        if (tableRemoves) {
          for (const id of tableRemoves) {
            const req = store.delete(id)
            req.onerror = () => {
              failure = req.error
            }
          }
        }
      }
    })
    if (!started.ok) reject(new IndexedDbError("Failed to start IndexedDB write transaction.", started.error))
  })
}
