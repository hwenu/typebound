import { strict as assert } from "node:assert"
import { test } from "node:test"
import { fields, job, TypeboundError, typebound } from "typebound"
import { carrier, carriersFor, finishDelivery, hashTerms } from "typebound/durable"
import { memory, type MemoryTx } from "typebound/testing"

test("a retry that crosses the lease deadline keeps one receipt and one job", async () => {
  const db = memory({ books: 0 })
  type Tx = MemoryTx<{ books: number }>
  const { action, write, compose } = typebound<Tx>()
  const mark = write("books.mark", (tx, _id: string) => {
    tx.data.books++
  })
  const print = job("books.print", fields({ id: "string" }))
  const book = action({
    name: "books.reserve",
    needs: "anyone",
    input: fields({ id: "string" }),
    reads: () => null,
    refuse: [],
    effects: [mark, print],
    change: ({ input }) => [mark(input.id), print.enqueue(input)],
    receipt: fields({}),
  })
  const app = compose({
    modules: [{ name: "desk", actions: [book] }],
    ports: { who: () => null, now: () => 0, ...db.ports },
  })
  const ask = () => db.transaction((tx) => app.run(book, tx, { request: "one", input: { id: "1" } }))
  const replies = await Promise.all(Array.from({ length: 12 }, ask))
  assert.equal(replies.filter((r) => r.kind === "done").length, 1)
  assert.equal(replies.filter((r) => r.kind === "already").length, 11)
  const { data, jobs, history } = db.snapshot()
  assert.deepEqual([data.books, jobs.length, history.length], [1, 1, 1])
  const [pending] = jobs
  assert.ok(pending)
  const handlers = carriersFor(app.modules, [
    carrier(print, () => {
      throw Error("disconnected")
    }),
  ])
  await assert.rejects(db.carry(pending.id, 0, handlers), /disconnected/)
  assert.equal((await ask()).kind, "already")
  assert.equal(await db.claim(pending.id, 59999), null)
  assert.equal((await db.claim(pending.id, 60001))?.attempt, 2)
})

test("time limits retain ownership of a successful in-flight job and drop obsolete reports", () => {
  const leased = { state: "sending", tries: 2, at: 86_400_200, createdAt: 0 } satisfies Parameters<
    typeof finishDelivery
  >[0]
  assert.equal(finishDelivery(leased, 1, true, 86_400_001), null)
  assert.deepEqual(finishDelivery(leased, 2, true, 86_400_001), { state: "sent", waitMs: null })
})

test("comparison keeps key order irrelevant and rejects unsupported request values before writing", async () => {
  const terms = (input: Record<string, unknown>) => hashTerms("s", "loans.borrow", input)
  assert.equal(await terms({ n: 1, title: "a" }), await terms({ title: "a", n: 1 }))
  assert.notEqual(await terms({ n: 1n }), await terms({ n: "1" }))
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, new Map(), Symbol(), () => {}]) {
    await assert.rejects(terms({ value }), TypeboundError)
  }
})
