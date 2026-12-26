import { test } from "node:test"
import assert from "node:assert/strict"
import { fields, event, job, permission, save, TypeboundError, typebound, type Entry, type Ports } from "typebound"

type Desk = { available: Set<string>; events: string[]; holds: Set<string>; user: string | null }
const { action, write, compose, guard, when, view } = typebound<Desk>()
const book = fields({ id: "string" })
const loans = permission("loans.borrow")
const borrowed = event("loans.borrowed", book)
const notice = job("loans.notice", book)
const mark = write("mark", (db, id: string) => {
  db.events.push("take " + id)
  db.available.delete(id)
  return { id }
})
const free = write("free", (db, id: string) => {
  db.events.push("free " + id)
  db.holds.delete(id)
  return { id: "wrong" }
})
const lend = action({
  name: "books.lend",
  needs: loans,
  scope: ({ input }) => input.id,
  input: book,
  receipt: book,
  reads: (db, { input }) => db.available.has(input.id),
  refuse: [["unavailable", ({ facts }) => !facts]],
  effects: [mark, borrowed, notice],
  change: ({ input }) => [save(mark(input.id)), borrowed.emit(input), notice.enqueue(input)],
})
const display = view({
  name: "books.display",
  needs: loans,
  input: fields({}),
  show: (db) => Array.from(db.available, (id) => ({ id })),
  may: [lend],
})
const held = guard(borrowed, "onHold", (db, { payload }) => db.holds.has(payload.id))
const clean = when(borrowed, { effects: [free], change: ({ payload }) => [free(payload.id)] })
const modules = [
  { name: "books", actions: [lend], views: [display] },
  { name: "holds", guards: [held], reactions: [clean] },
]
const call = { input: { id: "b" }, request: "1", scope: "north" }
function world() {
  const db: Desk = { available: new Set(["a", "b"]), holds: new Set(["a"]), events: [], user: "mira" }
  const log = new Map<string, Entry>()
  let reads = 0
  const ports: Ports<Desk, Desk> = {
    who: (db) => db.user,
    now: () => ++reads,
    may: (_, q) => (q.on === "private" ? { kind: "no", ask: ["staff"] } : { kind: "yes" }),
    enqueue: (tx, { name, now }) => {
      tx.events.push(name + " " + now)
    },
    history: {
      terms: (scope, op, input) => JSON.stringify([scope, op, input]),
      find: (_, r) => log.get(r.person + r.request) ?? null,
      add: (tx, e) => {
        tx.events.push("receipt " + e.at)
        log.set(e.person + e.request, e)
      },
    },
  }
  return { db, ports, log, app: compose({ permissions: [loans], modules, ports }) }
}

test("reads the clock once, commits follow-ups in order and only replays the saved value", async () => {
  const { app, db } = world()
  assert.deepEqual(await app.run(lend, db, call), { kind: "done", id: "b" })
  assert.deepEqual(await app.run(lend, db, call), { kind: "already", id: "b" })
  assert.deepEqual(await app.run(lend, db, { ...call, scope: "south" }), { kind: "otherTerms" })
  assert.deepEqual(db.events, ["take b", "loans.notice 1", "free b", "receipt 1"])
  assert.deepEqual(app.describe()[0]?.actions[0]?.refusals, ["unavailable", "onHold"])
})
test("guards, policy and own rules run before any write", async () => {
  const { app, db } = world()
  const request = (id: string) => app.run(lend, db, { ...call, input: { id } })
  assert.deepEqual(await request("a"), { kind: "refused", because: "onHold" })
  assert.deepEqual(await request("missing"), { kind: "refused", because: "unavailable" })
  assert.deepEqual(await request("private"), { kind: "denied", needs: "loans.borrow", ask: ["staff"] })
  db.user = null
  assert.deepEqual(await request("b"), { kind: "signedOut" })
  assert.deepEqual(db.events, [])
})
test("a view uses row scope for hints and hides data after sign-out", async () => {
  const { app, db } = world()
  db.available.add("private")
  const read = () => app.look(display, db, { input: {} })
  assert.deepEqual(
    (await read())?.map((row) => row.may["books.lend"]),
    ["yes", "yes", { no: "loans.borrow" }],
  )
  db.user = null
  assert.equal(await read(), null)
})
test("dynamic modules reject duplicates, unregistered events, missing queue and lookalike tokens", () => {
  const { ports } = world()
  const setup = (parts: typeof modules) => compose({ modules: parts, permissions: [loans], ports })
  assert.throws(() => setup([...modules, ...modules]), /Duplicate/)
  assert.throws(() => setup(modules.slice(1)), /emitter/)
  assert.throws(() => compose({ modules, permissions: [permission("loans.borrow")], ports }), /Unregistered/)
  const { enqueue: _, ...incomplete } = ports
  const dynamic: Ports<Desk, Desk> = incomplete
  assert.throws(() => compose({ modules, permissions: [loans], ports: dynamic }), /queue/)
})
test("a different declaration with the same name cannot replace a step", async () => {
  const { db, ports } = world()
  const wrong = write("mark", () => ({ id: "b" }))
  const op = action({
    name: "bad",
    input: book,
    receipt: book,
    needs: "anyone",
    reads: () => null,
    refuse: [],
    effects: [mark],
    change: () => [save(wrong(null))],
  })
  const app = compose({ modules: [{ name: "x", actions: [op] }], ports })
  await assert.rejects(app.run(op, db, call), /Undeclared effect/)
  assert.deepEqual(db.events, [])
})
test("two saved writes fail before the first write", async () => {
  const { db, ports } = world()
  const op = action({
    name: "bad",
    input: book,
    receipt: book,
    needs: "anyone",
    reads: () => null,
    refuse: [],
    effects: [mark],
    change: () => [save(mark("a")), save(mark("b"))],
  })
  const app = compose({ modules: [{ name: "x", actions: [op] }], ports })
  await assert.rejects(app.run(op, db, call), TypeboundError)
  assert.deepEqual(db.events, [])
})
test("replays re-read dynamic results and reject inconsistent stored IDs", async () => {
  const { db, ports, log } = world()
  const op = action({
    name: "claim",
    input: book,
    receipt: book,
    needs: "anyone",
    reads: () => null,
    refuse: [],
    effects: [mark],
    change: () => [save(mark("a"))],
    result: (db, { receipt }) => ({ id: receipt.id, current: db.user }),
  })
  const app = compose({ modules: [{ name: "x", actions: [op] }], ports })
  assert.deepEqual(await app.run(op, db, call), { kind: "done", id: "a", current: "mira" })
  assert.equal(JSON.stringify(log.get("1")).includes("mira"), false)
  db.user = null
  assert.deepEqual(await app.run(op, db, call), { kind: "already", id: "a", current: null })
  const entry = log.get("1")
  assert(entry?.kind === "done")
  log.set("1", { ...entry, receipt: { id: 123 } })
  await assert.rejects(app.run(op, db, call), TypeboundError)
})

test("failed attempt counted once, even when receipt response is lost", async () => {
  const { db, ports, log } = world()
  const count = write("attempt", (desk, s: string) => desk.events.push(s))
  const guess = action({
    name: "quiz.guess",
    needs: "anyone",
    input: book,
    reads: () => null,
    receipt: fields({}),
    effects: [count],
    refuse: [["miss", () => true, () => [count("missed")]]],
    change: () => [],
  })
  const app = compose({ modules: [{ name: "quiz", actions: [guess] }], ports })
  assert.deepEqual(await app.run(guess, db, call), { kind: "refused", because: "miss" })
  assert.deepEqual(await app.run(guess, db, call), { kind: "refused", because: "miss" })
  assert.deepEqual(await app.run(guess, db, { ...call, input: { id: "c" } }), { kind: "otherTerms" })
  assert.equal(log.size, 1)
  assert.deepEqual(db.events, ["missed", "receipt 1"])
})

test("a failed step propagates and no receipt is written", async () => {
  const { db, ports, log } = world()
  const expected = new Error("device offline")
  const fail = write("fail", async () => {
    throw expected
  })
  const op = action({
    name: "books.stop",
    input: book,
    needs: "anyone",
    reads: () => null,
    receipt: fields({}),
    effects: [fail, mark],
    refuse: [],
    change: () => [fail(null), mark("b")],
  })
  const app = compose({ modules: [{ name: "desk", actions: [op] }], ports })
  await assert.rejects(app.run(op, db, call), (e) => e === expected)
  assert.equal(log.size, 0)
  assert.deepEqual(db.events, [])
})

test("only declared receipt fields can reach history", async () => {
  const { db, ports, log } = world()
  const extra = write("extra", () => ({ id: "a", token: "sensitive" }))
  const op = action({
    name: "books.bad",
    input: book,
    needs: "anyone",
    reads: () => null,
    receipt: book,
    effects: [extra],
    refuse: [],
    change: () => [save(extra(null))],
  })
  const app = compose({ modules: [{ name: "desk", actions: [op] }], ports })
  await assert.rejects(app.run(op, db, call), TypeboundError)
  assert.equal(log.size, 0)
})

test("permission hints use the action fields, even when rows include presentation data", async () => {
  const { db, ports } = world()
  const cards = view({
    name: "books.cards",
    needs: loans,
    input: fields({}),
    show: () => [
      { id: "public", title: "One" },
      { id: "private", title: "Two" },
    ],
    may: [lend],
  })
  const app = compose({
    modules: [{ name: "desk", actions: [lend], views: [cards] }],
    permissions: [loans],
    ports,
  })
  assert.deepEqual(
    (await app.look(cards, db, { input: {} }))?.map((r) => r.may["books.lend"]),
    ["yes", { no: "loans.borrow" }],
  )
  assert.throws(() => book.parse({ id: "public", title: "One" }), TypeboundError)
})

test("an anonymous public view cannot advertise a signed-in action", async () => {
  const { db, ports } = world()
  db.user = null
  const edit = action({
    name: "books.edit",
    input: book,
    needs: "yourself",
    reads: () => null,
    refuse: [],
    effects: [],
    change: () => [],
    receipt: fields({}),
  })
  const cards = view({
    name: "books.cards",
    needs: "anyone",
    input: fields({}),
    show: () => ({ id: "b" }),
    may: [edit],
  })
  const app = compose({ modules: [{ name: "books", actions: [edit], views: [cards] }], ports })
  assert.deepEqual((await app.look(cards, db, { input: {} }))?.may["books.edit"], { no: "yourself" })
})
