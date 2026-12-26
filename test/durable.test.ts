import { strict as assert } from "node:assert"
import { test } from "node:test"
import { event, fields, job, typebound, TypeboundError } from "typebound"
import { carrier, carriersFor, retryPolicy } from "typebound/durable"
import { memory } from "typebound/testing"

const book = job("book.v2", fields({ title: "string" }))
const label = job("label", fields({ isbn: "number" }))
const print = carrier(book, (_ctx, { payload }) => {
  assert.equal(typeof payload.title, "string")
  return "done"
})
const { action, when, compose } = typebound<null>()
const added = event("added", fields({}))
const add = action({
  name: "add",
  needs: "anyone",
  input: fields({}),
  reads: () => null,
  refuse: [],
  effects: [added, book],
  change: () => [added.emit({})],
  receipt: fields({}),
})
const after = when(added, { effects: [label], change: () => [label.enqueue({ isbn: 123 })] })
const { modules } = compose({
  modules: [
    { name: "desk", actions: [add] },
    { name: "b", reactions: [after] },
  ],
  ports: { now: () => 1, who: () => null, enqueue: () => {} },
})
const stamp = carrier(label, async () => "done")
test("every job, including those in reactions, needs its own carrier", () => {
  // @ts-expect-error the reaction needs label
  assert.throws(() => carriersFor(modules, [print]), /label/)
  // @ts-expect-error the action needs book
  assert.throws(() => carriersFor(modules, [stamp]), /book.v2/)
  // @ts-expect-error an empty registry cannot handle the module
  assert.throws(() => carriersFor(modules, []), /book.v2/)
  assert.throws(() => carriersFor(modules, [print, stamp, print]), /Duplicate/)
  const impostor = carrier(job("book.v2", fields({})), () => "done")
  assert.throws(() => carriersFor(modules, [impostor, stamp]), /Conflicting/)
  assert.ok(Object.isFrozen(carriersFor(modules, [stamp, print])))
})
test("a stored payload is parsed before dispatch and a retained old carrier remains usable", async () => {
  let calls = 0
  const old = carrier(job("book.v1", fields({ id: "string" })), () => {
    calls++
    return "done"
  })
  const registry = carriersFor(modules, [stamp, print, old])
  const message = { id: "1", attempt: 1, payload: { id: 8 } }
  await assert.rejects(registry.deliver(undefined, "book.v1", message), TypeboundError)
  assert.equal(calls, 0)
  await assert.rejects(registry.deliver(undefined, "toString", message), TypeboundError)
  await registry.deliver(undefined, "book.v1", { ...message, payload: { id: "abc" } })
  assert.equal(calls, 1)
})
test("a custom policy travels with the job and cannot be changed during its lifetime", async () => {
  for (const n of [-2, 0, NaN, Infinity, 0.5]) assert.throws(() => retryPolicy({ leaseMs: n }), TypeboundError)
  assert.throws(() => retryPolicy({ initialMs: 101, maxMs: 100 }), TypeboundError)
  const policy = retryPolicy({ initialMs: 10, maxMs: 15, leaseMs: 5, lifetimeMs: 50 })
  const db = memory({}, policy)
  await db.transaction((tx) => db.ports.enqueue(tx, { name: book.name, payload: { title: "a" }, now: 0 }))
  const [job] = db.snapshot().jobs
  assert.ok(job)
  const { id } = job
  assert.equal((await db.claim(id, 0))?.attempt, 1)
  assert.equal(await db.claim(id, 4), null)
  assert.equal((await db.claim(id, 5))?.attempt, 2)
  assert.equal(await db.end(id, 1, true, 5), null)
  assert.deepEqual(await db.end(id, 2, false, 5), { state: "waiting", waitMs: 15 })
  assert.equal(await db.claim(id, 19), null)
  assert.equal((await db.claim(id, 20))?.attempt, 3)
  assert.equal(await db.claim(id, 50), null)
  assert.equal(db.snapshot().jobs[0]?.state, "gaveUp")
  assert.equal(db.snapshot().jobs[0]?.payload, undefined)
})
test("discard partial writes, reject escaped transactions, and isolate returned state", async () => {
  const db = memory({ count: 0 })
  await assert.rejects(
    db.transaction(async (tx) => {
      tx.data.count++
      await db.ports.enqueue(tx, { name: "broken", payload: {}, now: 0 })
      throw Error("interrupted")
    }),
    /interrupted/,
  )
  assert.deepEqual(db.snapshot(), { data: { count: 0 }, jobs: [], history: [] })
  const old = await db.transaction((tx) => tx)
  old.data.count = 100
  assert.equal(db.snapshot().data.count, 0)
  assert.throws(() => db.ports.enqueue(old, { name: "x", payload: {}, now: 0 }), TypeboundError)
})
const accepted = carrier(book, async (_ctx: { address: string }, { payload }) => {
  assert.equal(payload.title, "b")
  return "done"
})
test("an asynchronous handler infers the job schema and host context", async () => {
  assert.equal(
    await accepted.deliver({ address: "desk" }, { id: "1", attempt: 1, payload: { title: "b" } }),
    "done",
  )
})
