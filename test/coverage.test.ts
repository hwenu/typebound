import { test } from "node:test"
import assert from "node:assert/strict"
import { event, fields, job, typebound, TypeboundError } from "typebound"
import { carrier, carriersFor } from "typebound/durable"
import { coverage, memory, memoryObserver, type MemoryTx } from "typebound/testing"

function desk(limit = 64) {
  type Tx = MemoryTx<{ reserved: number; reviews: number }>
  const db = memory({ reserved: 0, reviews: 0 })
  const { action, compose, guard, when, write } = typebound<Tx>()
  const input = fields({ book: "string" })
  const loan = event("loan", input)
  const mail = job("mail", input)
  const count = write("miss", (tx) => {
    tx.data.reviews++
  })
  const mark = write("mark", (tx) => {
    tx.data.reserved++
  })
  const reserve = action({
    name: "reserve",
    needs: "anyone",
    input,
    reads: () => null,
    refuse: [["wrong", ({ input }) => input.book === "wrong", () => [count(null)]]],
    effects: [loan, count, mark],
    change: ({ input }) => [mark(null), loan.emit(input)],
    receipt: fields({}),
    result: (_, { input }) => {
      if (input.book === "abort") throw Error("abort")
      return {}
    },
  })
  const tape = memoryObserver({ limit })
  const app = compose({
    modules: [
      { name: "books", actions: [reserve] },
      {
        name: "alerts",
        guards: [guard(loan, "held", (_, { payload }) => payload.book === "held")],
        reactions: [when(loan, { effects: [mail], change: ({ payload }) => [mail.enqueue(payload)] })],
      },
    ],
    observe: tape.observe,
    ports: { ...db.ports, who: () => null, now: () => 1 },
  })
  const registry = carriersFor(app.modules, [carrier(mail, () => "done")])
  const manifest = app.describe({ format: "manifest", carriers: registry })
  const call = (book: string, request = book) =>
    db.transaction((tx) => app.run(reserve, tx, { input: { book }, request }))
  const deliver = () => db.carry("1", 1, registry, tape)
  return { tape, manifest, call, deliver, db }
}

test("observable behaviour coverage names exactly the scenario removed from the suite", async () => {
  const { call, manifest, tape, deliver, db } = desk()
  await call("held")
  await assert.rejects(call("abort"), /abort/)
  assert.equal(db.snapshot().data.reserved, 0)
  const initial = coverage(manifest, tape.snapshot())
  assert(initial.operations[0]?.misses.includes("event:loan"))
  assert(initial.operations[0]?.misses.includes("write:mark"))
  assert(initial.operations[0]?.hits.includes("guard:held:blocked"))
  await call("wrong")
  await call("wrong")
  await call("ok")
  await call("ok")
  await deliver()
  const report = coverage(manifest, tape.snapshot())
  assert.deepEqual(report.operations[0]?.misses, ["otherTerms"])
  assert.equal(report.operations[0]?.failures, 1)
  assert(report.operations[0]?.hits.includes("replay:wrong"))
  assert(report.operations[0]?.hits.includes("reaction:alerts:0"))
  assert.deepEqual(report.jobs[0]?.hits, ["sent"])
  await call("different", "ok")
  const complete = coverage(manifest, tape.snapshot())
  assert.equal(complete.hit, report.hit + 1)
  assert.equal(complete.total, initial.total)
  assert.equal(complete.evidence, "complete")
  assert.deepEqual(complete.operations[0]?.misses, [])
  assert.equal(db.snapshot().data.reviews, 1)
  assert.equal(db.snapshot().jobs.length, 1)
})

test("lost, malformed, sampled and unrelated records never establish full coverage", async () => {
  const { call, manifest, tape } = desk(2)
  await call("ok")
  await call("ok")
  await call("ok")
  const snapshot = tape.snapshot()
  assert.deepEqual(coverage(manifest, snapshot).issues, ["dropped"])
  assert.equal(coverage(manifest, { ...snapshot, sampled: true }).evidence, "incomplete")
  const [record] = snapshot.records
  assert(record?.kind === "action" && record.outcome === "done")
  const report = coverage(manifest, { records: [{ ...record, name: "SECRET" }], dropped: 0 })
  assert.equal(report.hit, 0)
  assert.deepEqual(report.issues, ["unknown"])
  assert(!JSON.stringify(report).includes("SECRET"))
  assert.deepEqual(coverage(manifest, { records: [{ ...record, truncated: 3 }], dropped: 0 }).issues, [
    "truncated",
  ])
  assert.throws(
    () => coverage(manifest, { records: [record, { ...record, revision: "wrong" }], dropped: 0 }),
    TypeboundError,
  )
})

test("an omitted or duplicated attempt is visible even if a sink lost it before snapshotting", async () => {
  const { call, tape, manifest } = desk()
  await call("ok")
  await call("held")
  await call("wrong")
  const [first, second, last] = tape.snapshot().records
  assert(first && second && last)
  for (const records of [
    [first, last],
    [first, second, last, last],
  ]) {
    assert.deepEqual(coverage(manifest, { records, dropped: 0 }).issues, ["sequence"])
  }
})

test("invalid wire observations cannot claim a success", async () => {
  const { call, tape, manifest } = desk()
  await call("ok")
  const [first] = tape.snapshot().records
  assert(first?.kind === "action" && first.outcome === "done")
  for (const edit of [
    { history: "replay" },
    { durationMs: -1 },
    { trace: "SECRET" },
    { kind: "wake", name: null, job: null, outcome: "skipped", stage: "SECRET" },
    { steps: [{ kind: "event", name: "loan", completed: 1, attempted: 1, failed: 0, payload: "SECRET" }] },
    { links: [{ name: "mail", job: null, payload: "SECRET" }] },
    { carrier: "done" },
    { steps: [{ kind: "rule", name: "SECRET", attempted: 1, completed: 1, failed: 0, matched: 0 }] },
    { policy: "SECRET" },
    { policy: "denied" },
    { identity: "missing" },
    { identity: "system" },
    { links: [{ name: "SECRET", job: null }] },
    {
      steps: [
        {
          kind: "guard",
          name: "held",
          module: "SECRET",
          index: 0,
          attempted: 1,
          completed: 1,
          failed: 0,
          matched: 0,
        },
      ],
    },
    {
      steps: [
        { kind: "reaction", name: "SECRET", module: "alerts", index: 0, attempted: 1, completed: 1, failed: 0 },
      ],
    },
    { steps: [{ kind: "event", name: "loan", completed: 1, attempted: 0, failed: 0 }] },
    { links: [{ job: "SECRET", name: "mail" }] },
    { payload: "SECRET" },
    { identity: null },
    { stage: "SECRET" },
    { sequence: 0 },
    { outcome: "wrong" },
  ]) {
    const snapshot = JSON.parse(JSON.stringify({ records: [{ ...first, ...edit }], dropped: 0 }))
    const report = coverage(manifest, snapshot)
    assert.equal(report.hit, 0)
    assert.deepEqual(report.issues, ["unknown"])
  }
})

test("contradictory steps, terminal stages and job counts give no coverage credit", async () => {
  const { call, tape, manifest } = desk()
  await call("ok")
  await call("held")
  await call("wrong")
  const [done, veto, counted] = tape.snapshot().records
  assert(done?.outcome === "done" && veto?.outcome === "refused" && counted?.outcome === "refused")
  assert.equal(coverage(manifest, tape.snapshot()).evidence, "complete")
  const edits = [
    { ...veto, steps: veto.steps.map((s) => (s.kind === "event" ? { ...s, completed: 1 } : s)) },
    { ...veto, steps: done.steps, links: done.links },
    { ...veto, steps: veto.steps.filter((s) => s.kind !== "guard") },
    { ...veto, steps: veto.steps.map((s) => (s.kind === "guard" ? { ...s, matched: 0 } : s)) },
    { ...counted, steps: done.steps, links: done.links },
    { ...counted, steps: counted.steps.filter((s) => s.kind !== "write") },
    { ...done, steps: done.steps.map((s) => (s.kind === "write" ? { ...s, failed: 1, completed: 0 } : s)) },
    { ...done, steps: done.steps.map((s) => (s.kind === "guard" ? { ...s, matched: 1 } : s)) },
    { ...done, steps: done.steps.filter((s) => s.kind !== "event") },
    { ...done, steps: done.steps.filter((s) => s.kind !== "reaction") },
    { ...done, steps: done.steps.filter((s) => s.kind !== "guard") },
    { ...done, steps: done.steps.filter((s) => s.kind !== "reaction" && s.kind !== "job"), links: [] },
    { ...done, steps: done.steps.filter((s) => s.kind === "job") },
    { ...done, links: [] },
    { ...done, links: [...done.links, ...done.links] },
    { ...done, stage: "identity" },
  ]
  for (const record of edits) {
    const snapshot = JSON.parse(JSON.stringify({ records: [record], dropped: 0 }))
    const report = coverage(manifest, snapshot)
    assert.deepEqual(report.issues, ["unknown"], JSON.stringify(record))
    assert.equal(report.hit, 0)
  }
})

test("correlated repeated effects and a counted refusal work with history disabled", async () => {
  const { compose, action, when, guard } = typebound()
  const tape = memoryObserver()
  const ready = event("ready", fields({}))
  const ticket = job("ticket", fields({}))
  const send = action({
    name: "dispatch",
    needs: "anyone",
    input: fields({ held: "boolean" }),
    reads: () => null,
    refuse: [["review", ({ input }) => input.held, () => [ticket.enqueue({})]]],
    effects: [ready, ticket],
    change: () => [ready.emit({}), ready.emit({}), ticket.enqueue({})],
    receipt: fields({}),
  })
  const app = compose({
    observe: tape.observe,
    modules: [
      {
        name: "desk",
        actions: [send],
        guards: [guard(ready, "late", () => false)],
        reactions: [when(ready, { effects: [ticket], change: () => [ticket.enqueue({})] })],
      },
    ],
    ports: { who: () => null, now: () => 1, enqueue: () => {} },
  })
  for (const held of [true, false]) await app.run(send, {}, { input: { held } })
  const snapshot = tape.snapshot()
  const [no, yes] = snapshot.records
  assert(no?.outcome === "refused" && no.stage === "enqueue" && no.counted && no.history === "disabled")
  assert(yes?.outcome === "done" && yes.links.length === 3 && yes.links.every((link) => link.job === null))
  const report = coverage(app.describe({ format: "manifest" }), snapshot)
  assert.deepEqual(report.issues, [])
  assert.deepEqual(report.operations[0]?.misses, ["guard:late:blocked"])
})
