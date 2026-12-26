import assert from "node:assert/strict"
import { test } from "node:test"
import {
  event,
  fields,
  job,
  permission,
  save,
  typebound,
  TypeboundError,
  type Observation,
  type Observer,
} from "typebound"
import { memory, memoryObserver, type MemoryTx } from "typebound/testing"

type State = { issued: number; misses: number; notices: number }
const { action, view, compose, write, guard, when } = typebound<MemoryTx<State>>()
const manage = permission("desk.manage")
const book = fields({ id: "string" })
const held = event("book.held", book)
const email = job("mail", book)
const issue = write("issue", (tx, _id: string) => ({ number: ++tx.data.issued }))
const miss = write("miss", (tx) => {
  tx.data.misses++
})
const notify = write("notify", (tx) => {
  tx.data.notices++
})
const reserve = action({
  name: "book.reserve",
  needs: manage,
  input: book,
  reads: () => null,
  refuse: [
    ["full", ({ input }) => input.id === "full"],
    ["wrong", ({ input }) => input.id === "wrong" && { about: { value: "SECRET" } }, () => [miss(null)]],
  ],
  effects: [miss, issue, held],
  change: ({ input }) => [save(issue(input.id)), held.emit(input)],
  receipt: fields({ number: "number" }),
})
const report = action({
  name: "desk.report",
  needs: "system",
  input: book,
  reads: () => null,
  refuse: [],
  effects: [],
  change: () => [],
  receipt: fields({}),
})
const show = view({
  name: "book.show",
  needs: manage,
  input: book,
  may: [reserve],
  show: (_, { input }) => (input.id === "missing" ? null : input),
})
const modules = [
  { name: "desk", actions: [reserve, report], views: [show] },
  {
    name: "alerts",
    guards: [guard(held, "blocked", (_, { payload }) => payload.id === "veto")],
    reactions: [
      when(held, { effects: [notify, email], change: ({ payload }) => [notify(null), email.enqueue(payload)] }),
    ],
  },
]
function desk(observe?: Observer) {
  const store = memory<State>({ issued: 0, misses: 0, notices: 0 })
  const host = { person: "SECRET-caller", allow: true, calls: 0, time: 10 }
  const app = compose({
    modules,
    permissions: [manage],
    observe,
    timer: () => host.time++,
    correlate: () => ({ intent: "0".repeat(32), trace: "SECRET-trace", execution: "1".repeat(32) }),
    ports: {
      ...store.ports,
      who: () => host.person || null,
      now: () => ++host.calls,
      may: () => (host.allow ? { kind: "yes" } : { kind: "no", ask: ["SECRET"], needs: "SECRET-needs" }),
    },
  })
  const run = (id: string, request = "SECRET-request") =>
    store.transaction((tx) => app.run(reserve, tx, { input: { id }, scope: "SECRET-scope", request }))
  return { store, host, app, run }
}

test("success, identical retry and changed terms are three attempts at one decision", async () => {
  const tape = memoryObserver()
  const { run, store, app, host } = desk(tape.observe)
  assert.deepEqual(await run("SECRET-book"), { kind: "done", number: 1 })
  host.allow = false
  assert.deepEqual(await run("SECRET-book"), { kind: "already", number: 1 })
  assert.deepEqual(await run("another"), { kind: "otherTerms" })
  assert.deepEqual(store.snapshot().data, { issued: 1, misses: 0, notices: 1 })
  assert.equal(store.snapshot().jobs.length, 1)
  assert.equal(store.snapshot().history.length, 1)
  assert.equal(host.calls, 2)
  const { records, dropped } = tape.snapshot()
  assert.equal(dropped, 0)
  assert.equal(records.length, 3, "missing completion")
  assert.deepEqual(
    records.map((r) => r.kind === "action" && [r.sequence, r.outcome, r.policy, r.history, r.steps.length]),
    [
      [1, "done", "allowed", "stored", 8],
      [2, "already", "skipped", "replay", 0],
      [3, "otherTerms", "skipped", "conflict", 0],
    ],
    "replay credited twice",
  )
  for (const r of records) {
    assert.equal(r.revision, app.describe({ format: "manifest" }).revision)
    assert.equal(r.durationMs, 1)
    assert.equal(r.intent, "0".repeat(32))
    assert.equal(r.name, "book.reserve")
    assert(Object.isFrozen(r))
  }
  const first = records[0]
  assert(first?.kind === "action")
  assert.equal(first.module, "desk")
  assert.equal(first.needs, "desk.manage")
  assert.equal(first.identity, "authenticated")
  assert(Object.isFrozen(first.steps[0]))
  assert.deepEqual(
    first.steps.map((s) => [s.kind, s.name, s.completed]),
    [
      ["rule", "full", 1],
      ["rule", "wrong", 1],
      ["event", "book.held", 1],
      ["guard", "blocked", 1],
      ["write", "issue", 1],
      ["reaction", "book.held", 1],
      ["write", "notify", 1],
      ["job", "mail", 1],
    ],
  )
  assert.equal(first.links.length, 1)
  assert(!JSON.stringify(records).includes("SECRET"), "private marker escaped")
})

test("view diagnostics distinguish three nulls without extra lookups or leaking per-row hints", async () => {
  const tape = memoryObserver()
  const { app, store, host } = desk(tape.observe)
  const look = (id: string) =>
    store.transaction((tx) => app.look(show, tx, { input: { id }, scope: "SECRET-scope" }))
  assert.deepEqual(await look("SECRET-value"), { id: "SECRET-value", may: { "book.reserve": "yes" } })
  assert.equal(await look("missing"), null)
  host.allow = false
  assert.equal(await look("SECRET-denied"), null)
  host.person = ""
  assert.equal(await look("SECRET-nobody"), null)
  assert.equal(host.calls, 2)
  const { records } = tape.snapshot()
  assert.deepEqual(
    records.map((r) => r.kind === "view" && [r.name, r.outcome, r.identity, r.policy]),
    [
      ["book.show", "shown", "authenticated", "allowed"],
      ["book.show", "missing", "authenticated", "allowed"],
      ["book.show", "denied", "authenticated", "denied"],
      ["book.show", "signedOut", "missing", "skipped"],
    ],
  )
  assert(!JSON.stringify(records).includes("SECRET"), "private marker escaped")
})

test("refusals, vetoes, replay, system identity, and thrown validation errors stay distinct", async () => {
  const records: Observation[] = []
  const { run, host, app, store } = desk((record) => records.push(record))
  for (const id of ["full", "veto", "wrong", "wrong"]) assert.equal((await run(id)).kind, "refused")
  const system = () =>
    store.transaction((tx) => app.system(report, tx, { input: { id: "system" }, request: "system" }))
  host.allow = false
  assert.equal((await run("other", "b")).kind, "denied")
  assert.equal((await system()).kind, "denied")
  host.person = ""
  assert.equal((await run("wrong")).kind, "signedOut")
  assert.equal((await system()).kind, "done")
  host.person = "SECRET-caller"
  await assert.rejects(run("x", ""), TypeboundError)
  assert.equal(store.snapshot().data.misses, 1)
  assert.equal(store.snapshot().history.length, 2)
  assert.equal(store.snapshot().jobs.length, 0)
  assert.deepEqual(
    records.map((r) => (r.outcome === "refused" ? [r.reason, r.source, r.counted] : r.outcome)),
    [
      ["full", "rule", false],
      ["blocked", "guard", false],
      ["wrong", "rule", true],
      ["wrong", "replay", true],
      "denied",
      "denied",
      "signedOut",
      "done",
      "threw",
    ],
    "mislabelled veto",
  )
  const veto = records[1]
  assert(veto?.kind === "action")
  assert.deepEqual(
    veto.steps.filter((s) => s.kind === "event"),
    [{ name: "book.held", kind: "event", attempted: 1, completed: 0, failed: 0 }],
  )
  assert(!veto.steps.some((s) => s.kind === "reaction"))
  const replay = records[3]
  assert(replay?.kind === "action")
  assert.deepEqual(replay.steps, [])
  assert.equal(replay.policy, "skipped")
  const rejectedSystem = records[5]
  assert(
    rejectedSystem?.kind === "system" &&
      rejectedSystem.identity === "authenticated" &&
      rejectedSystem.policy === "skipped",
  )
  const sys = records[7]
  assert(sys?.kind === "system" && sys.identity === "system" && sys.policy === "skipped")
  const thrown = records[8]
  assert(thrown?.outcome === "threw" && thrown.error === "request" && thrown.stage === "request")
  assert(!JSON.stringify(records).includes("SECRET"), "private marker escaped")
})

test("a delivery joins the real queued job across attempts without exposing the provider key", async () => {
  const { carrier, carriersFor } = await import("typebound/durable")
  const tape = memoryObserver()
  const { store, app, run } = desk(tape.observe)
  const keys = new Set<string>()
  const registry = carriersFor(app.modules, [
    carrier(email, (_, { id, attempt }) => {
      keys.add(id)
      return attempt === 1 ? "retry" : "done"
    }),
  ])
  await run("SECRET-book")
  const [job] = store.snapshot().jobs
  assert(job)
  const deliver = (now: number) => store.carry(job.id, now, registry, tape)
  assert.deepEqual(await deliver(1), { state: "waiting", waitMs: 1000 })
  assert.equal(await deliver(1000), null)
  assert.deepEqual(await deliver(1001), { state: "sent", waitMs: null })
  assert.equal(keys.size, 1)
  const { records } = tape.snapshot()
  const [action] = records
  assert(action?.kind === "action")
  const link = action.links[0]?.job
  assert(link && link !== job.id)
  assert.deepEqual(
    records.map((r) => [r.kind, r.outcome]),
    [
      ["action", "done"],
      ["delivery", "waiting"],
      ["wake", "early"],
      ["delivery", "sent"],
    ],
  )
  const deliveries = records.filter((r) => r.kind === "delivery")
  assert.deepEqual(
    deliveries.map((r) => [r.name, r.job, r.attempt, r.carrier, r.report, r.waitMs]),
    [
      ["mail", link, 1, "retry", "done", 1000],
      ["mail", link, 2, "done", "done", null],
    ],
    "disconnected job link",
  )
  assert(records.every((r) => r.revision === action.revision))
  assert(!JSON.stringify(records).includes("SECRET"), "private marker escaped")
})
