import assert from "node:assert/strict"
import { test } from "node:test"
import {
  app,
  boolean,
  create,
  event,
  group,
  integer,
  list,
  machine,
  number,
  operation,
  optional,
  read,
  record,
  role,
  start,
  text,
  thing,
  unique,
} from "typebound"
import { indexeddb } from "typebound/indexeddb"
import { factory } from "../../../examples/workflow/app.ts"
import { busy, good, refusal, world } from "../../../test/support/world.ts"

type FakeDbState = {
  version: number
  stores: Map<string, Map<string, unknown>>
}

type FakeIdb = {
  factory: IDBFactory
  durabilities: (IDBTransactionDurability | undefined)[]
  rawPut(dbName: string, storeName: string, row: Record<string, unknown>): void
}

// Strict in-memory IDBFactory fake: supports version upgrades, close/reopen,
// records requested durability, and fails if put/delete runs after a microtask
// inside a live readwrite transaction (catching auto-commit hazards).
function createFakeIndexedDb(): FakeIdb {
  const databases = new Map<string, FakeDbState>()
  const durabilities: (IDBTransactionDurability | undefined)[] = []

  function ensureDb(dbName: string): FakeDbState {
    const existing = databases.get(dbName)
    if (existing) return existing
    const created: FakeDbState = { version: 1, stores: new Map() }
    databases.set(dbName, created)
    return created
  }

  function makeStoreNames(state: FakeDbState): DOMStringList {
    const names = [...state.stores.keys()]
    return {
      get length() {
        return names.length
      },
      contains: (value: string) => state.stores.has(value),
      item: (index: number) => names[index] ?? null,
      [Symbol.iterator]: () => names[Symbol.iterator](),
    } as DOMStringList
  }

  function makeDatabase(dbName: string, state: FakeDbState): IDBDatabase {
    let isClosed = false
    const db = {
      name: dbName,
      get version() {
        return state.version
      },
      get objectStoreNames() {
        return makeStoreNames(state)
      },
      onversionchange: null as ((this: IDBDatabase, ev: IDBVersionChangeEvent) => unknown) | null,
      createObjectStore(storeName: string) {
        if (!state.stores.has(storeName)) state.stores.set(storeName, new Map())
        return {} as IDBObjectStore
      },
      close() {
        isClosed = true
      },
      transaction(
        storeNames: string | Iterable<string>,
        mode?: IDBTransactionMode,
        txOptions?: IDBTransactionOptions,
      ) {
        if (isClosed) throw new Error("Database is closed")
        const names = typeof storeNames === "string" ? [storeNames] : [...storeNames]
        for (const n of names) if (!state.stores.has(n)) throw new Error(`Missing object store ${n}`)
        if (mode === "readwrite") durabilities.push(txOptions?.durability)

        let active = true
        let scheduled = false
        let failed = false
        const staged: (() => void)[] = []
        const tx: {
          mode: IDBTransactionMode
          error: DOMException | null
          oncomplete: ((this: IDBTransaction, ev: Event) => unknown) | null
          onerror: ((this: IDBTransaction, ev: Event) => unknown) | null
          onabort: ((this: IDBTransaction, ev: Event) => unknown) | null
          objectStore(storeName: string): IDBObjectStore
        } = {
          mode: mode ?? "readonly",
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore(storeName: string) {
            const backing = state.stores.get(storeName)!
            const ensureActive = () => {
              if (!active) throw new Error("TransactionInactiveError: attempted write after auto-commit boundary")
            }
            const makeReq = <T>(work: () => T): IDBRequest<T> => {
              const req = {
                result: undefined as unknown as T,
                error: null as DOMException | null,
                onsuccess: null as ((this: IDBRequest<T>, ev: Event) => unknown) | null,
                onerror: null as ((this: IDBRequest<T>, ev: Event) => unknown) | null,
              }
              queueMicrotask(() => {
                if (failed) return
                try {
                  req.result = work()
                  req.onsuccess?.call(req as unknown as IDBRequest<T>, new Event("success"))
                } catch (err) {
                  failed = true
                  req.error = err as DOMException
                  tx.error = err as DOMException
                  req.onerror?.call(req as unknown as IDBRequest<T>, new Event("error"))
                  tx.onerror?.call(tx as unknown as IDBTransaction, new Event("error"))
                }
              })
              return req as unknown as IDBRequest<T>
            }
            return {
              getAll() {
                ensureActive()
                return makeReq(() => structuredClone([...backing.values()]))
              },
              put(value: unknown) {
                ensureActive()
                const cloned = structuredClone(value) as { id: string }
                staged.push(() => backing.set(cloned.id, cloned))
                return makeReq(() => cloned.id)
              },
              delete(key: IDBValidKey) {
                ensureActive()
                const id = String(key)
                staged.push(() => backing.delete(id))
                return makeReq(() => undefined)
              },
            } as unknown as IDBObjectStore
          },
        }

        // Strict auto-commit model: any readwrite/readonly tx becomes inactive once the
        // synchronous turn finishes, then commits all staged ops atomically on the next tick.
        if (!scheduled) {
          scheduled = true
          queueMicrotask(() => {
            active = false
            queueMicrotask(() => {
              if (failed) return
              for (const fn of staged) fn()
              tx.oncomplete?.call(tx as unknown as IDBTransaction, new Event("complete"))
            })
          })
        }
        return tx as unknown as IDBTransaction
      },
    }
    return db as unknown as IDBDatabase
  }

  const factory = {
    open(dbName: string, version?: number) {
      const req = {
        result: undefined as unknown as IDBDatabase,
        error: null as DOMException | null,
        onsuccess: null as ((this: IDBOpenDBRequest, ev: Event) => unknown) | null,
        onerror: null as ((this: IDBOpenDBRequest, ev: Event) => unknown) | null,
        onupgradeneeded: null as ((this: IDBOpenDBRequest, ev: IDBVersionChangeEvent) => unknown) | null,
        onblocked: null as ((this: IDBOpenDBRequest, ev: IDBVersionChangeEvent) => unknown) | null,
      }
      queueMicrotask(() => {
        const existed = databases.has(dbName)
        const state = ensureDb(dbName)
        const target = version ?? state.version
        if (target < state.version) {
          req.error = new Error("VersionError") as unknown as DOMException
          req.onerror?.call(req as unknown as IDBOpenDBRequest, new Event("error"))
          return
        }
        const shouldUpgrade = !existed || target > state.version
        if (target > state.version) state.version = target
        const db = makeDatabase(dbName, state)
        req.result = db
        if (shouldUpgrade)
          req.onupgradeneeded?.call(req as unknown as IDBOpenDBRequest, {} as IDBVersionChangeEvent)
        req.onsuccess?.call(req as unknown as IDBOpenDBRequest, new Event("success"))
      })
      return req as unknown as IDBOpenDBRequest
    },
  } as unknown as IDBFactory

  return {
    factory,
    durabilities,
    rawPut(dbName, storeName, row) {
      const state = ensureDb(dbName)
      const store = state.stores.get(storeName) ?? new Map<string, unknown>()
      store.set(String(row["id"]), structuredClone(row))
      state.stores.set(storeName, store)
    },
  }
}

const anyone = role("anyone")
const Member = record("member", {
  email: unique(text),
  age: number,
  admin: boolean,
  tags: list(text),
  home: group({ city: text }),
  nick: optional(unique(text)),
  visits: integer,
})
const { email, ...others } = Member.fields
const Joined = event("Joined", Member)
const join_ = create(Member, {
  does: "Join.",
  who: anyone,
  input: { email, ...others },
  sets: {
    email: "input",
    age: "input",
    admin: "input",
    tags: "input",
    home: "input",
    nick: "input",
    visits: "input",
  },
  shows: ["email", "age", "admin", "tags", "home", "nick", "visits"],
  emits: Joined,
})
const club = app({
  name: "club",
  things: {
    member: thing(Member, { states: machine({ new: { join: "in" }, in: {} }), operations: { join: join_ } }),
  },
})
const sam = {
  email: "sam@x",
  age: 1.5,
  admin: true,
  tags: ["a", "b"],
  home: { city: "Leeds" },
  nick: null,
  visits: 3,
}

test("indexeddb gives back every field kind, enforces scope uniqueness, and rolls back on throw", async () => {
  const fake = createFakeIndexedDb()
  const store = indexeddb(club, "club-db", { idb: fake.factory })
  const live = start(club, { store })
  const me = live.as({ id: "me", roles: ["anyone"] })

  const { ok, id, state, repeat, ...kept } = good(await me.member.join(sam))
  assert.deepEqual([ok, state, repeat, kept], [true, "in", false, sam])
  assert.ok(id)
  assert.deepEqual(refusal(await me.member.join(sam)), { tag: "Taken", field: "email" })
  good(await me.member.join({ ...sam, email: "kim@x" }))
  good(await live.as({ id: "me", roles: ["anyone"], scope: "other" }).member.join(sam))

  // Atomic rollback: zero writes committed if work throws.
  const saving = store.transaction(async (tx) => {
    await tx.put("typeboundHistory", { id: "rolled-back", scope: "" })
    throw new Error("stop")
  })
  await assert.rejects(saving, /stop/)
  assert.equal(await store.transaction((tx) => tx.get("typeboundHistory", "rolled-back")), null)
  assert.ok(fake.durabilities.length > 0 && fake.durabilities.every((d) => d === "strict"))
  await store.close()
})

test("indexeddb persists the full factory workflow across close and reopen", async () => {
  const fake = createFakeIndexedDb()
  const first = indexeddb(factory, "factory-db", { idb: fake.factory })
  const w = world({ store: first })
  const { task, run } = await busy(w)
  good(await w.pi.run.submit(run, { files: ["a.ts", "b.ts"] }))
  await first.close()

  const reopened = indexeddb(factory, "factory-db", { idb: fake.factory })
  const again = world({ store: reopened })
  assert.deepEqual(good(await again.bo.run.queue()).found, [
    { id: run, state: "checking", task, worker: "pi", files: ["a.ts", "b.ts"] },
  ])
  good(await again.bo.run.approve(run))
  assert.equal(good(await again.ada.task.show(task)).state, "done")
  assert.equal((await again.live.history({ thing: "run", id: run })).length, 4)
  await reopened.close()
})

test("indexeddb enforces single-broadcast replay:'refuse' across reopen and concurrent callers", async () => {
  const Attempt = record("attempt", { digest: text })
  const prepare = create(Attempt, {
    does: "Prepare.",
    who: anyone,
    input: { digest: text },
    sets: { digest: "input" },
    shows: ["digest"],
    emits: event("Prepared", Attempt),
  })
  const claim = operation(Attempt, {
    does: "Claim once.",
    who: anyone,
    input: { digest: text },
    replay: "refuse",
    shows: ["digest"],
    emits: event("Claimed", Attempt),
  })
  const show = read(Attempt, { does: "Read.", who: anyone, shows: ["digest"] })
  const payments = app({
    name: "payments",
    things: {
      attempt: thing(Attempt, {
        states: machine({ new: { prepare: "prepared" }, prepared: { claim: "claimed" }, claimed: {} }),
        operations: { prepare, claim },
        reads: { show },
      }),
    },
  })

  const fake = createFakeIndexedDb()
  const storeA = indexeddb(payments, "pay-db", { idb: fake.factory })
  const storeB = indexeddb(payments, "pay-db", { idb: fake.factory })
  const meA = start(payments, { store: storeA }).as({ id: "alice", roles: ["anyone"] })
  const meB = start(payments, { store: storeB }).as({ id: "alice", roles: ["anyone"] })

  const prep = good(await meA.attempt.prepare({ digest: "sha256:1" }))
  const racing = await Promise.all([
    meA.attempt.claim(prep.id, { digest: "sha256:1" }, { request: "c-1" }),
    meB.attempt.claim(prep.id, { digest: "sha256:1" }, { request: "c-1" }),
  ])
  assert.equal(racing.filter((r) => r.ok && !r.repeat).length, 1)
  assert.deepEqual(
    racing.find((r) => !r.ok),
    { ok: false, error: { tag: "RequestRepeated", id: prep.id } },
  )
  await storeA.close()
  await storeB.close()

  const reopened = indexeddb(payments, "pay-db", { idb: fake.factory })
  const after = start(payments, { store: reopened }).as({ id: "alice", roles: ["anyone"] })
  assert.deepEqual(refusal(await after.attempt.claim(prep.id, { digest: "sha256:1" }, { request: "c-1" })), {
    tag: "RequestRepeated",
    id: prep.id,
  })
  assert.equal(good(await after.attempt.show(prep.id)).state, "claimed")
  await reopened.close()

  // Closed store refuses further transactions cleanly.
  await assert.rejects(
    reopened.transaction(async () => "nope"),
    /closed/,
  )
})

test("indexeddb upgrades object stores on new things and rejects OldRows", async () => {
  const fake = createFakeIndexedDb()
  const v1 = indexeddb(club, "migrate-db", { idb: fake.factory })
  const me = start(club, { store: v1 }).as({ id: "me", roles: ["anyone"] })
  good(await me.member.join(sam))
  await v1.close()

  // Adding a second thing triggers an automatic version upgrade without losing member rows.
  const Note = record("note", { body: text })
  const v2App = app({
    name: "club",
    things: {
      member: club.things.member,
      note: thing(Note, {
        states: machine({ new: { add: "saved" }, saved: {} }),
        operations: {
          add: create(Note, {
            does: "Add.",
            who: anyone,
            input: { body: text },
            sets: { body: "input" },
            emits: event("NoteAdded", Note),
          }),
        },
      }),
    },
  })
  const v2 = indexeddb(v2App, "migrate-db", { idb: fake.factory })
  const me2 = start(v2App, { store: v2 }).as({ id: "me", roles: ["anyone"] })
  good(await me2.note.add({ body: "hello" }))
  assert.deepEqual(refusal(await me2.member.join(sam)), { tag: "Taken", field: "email" })
  await v2.close()

  // OldRows check rejects saved rows missing required fields or in removed states.
  fake.rawPut("bad-db", "member", { id: "1", scope: "", state: "ghost" })
  const bad = indexeddb(club, "bad-db", { idb: fake.factory })
  await assert.rejects(
    bad.transaction(async () => undefined),
    {
      name: "OldRows",
      message: /The saved member rows don't fit the plan: 1 saved as ghost, which isn't a state any more/,
    },
  )
})

test("indexeddb throws clearly when IndexedDB is unavailable", async () => {
  const store = indexeddb(club, "no-idb")
  await assert.rejects(
    store.transaction(async () => undefined),
    /IndexedDB is not available/,
  )
})
