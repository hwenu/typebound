import { test } from "node:test"
import assert from "node:assert/strict"
import { job, fields, typebound } from "typebound"
import { carrier, carriersFor } from "typebound/durable"
import { carry, errands } from "typebound/convex/durable"
import { memoryObserver } from "typebound/testing"

function transport(fault) {
  const tape = memoryObserver()
  const print = job("print", fields({ book: "string" }))
  const { action, compose } = typebound()
  const order = action({
    name: "reserve",
    needs: "anyone",
    input: fields({}),
    reads: () => null,
    refuse: [],
    effects: [print],
    change: () => [print.enqueue({ book: "SECRET-text" })],
    receipt: fields({}),
  })
  const component = { errands: { claim: "claim", save: "save", get: "get" } }
  const error = new Error("SECRET-exception")
  const id = "SECRET-id"
  const ctx = {
    async runMutation(ref) {
      if (ref === fault) throw error
      if (ref === "save") return id
      if (ref === "claim")
        return fault === "early" || fault === "expired"
          ? null
          : {
              kind: fault === "unknown" ? "SECRET-unknown" : "print",
              attempt: 2,
              payload: { book: "SECRET-text" },
            }
      if (ref === "report")
        return fault === "stale"
          ? { kind: "refused", because: "alreadyEnded" }
          : { kind: "done", state: "waiting", waitMs: 2000 }
      throw new Error("unexpected mutation")
    },
    async runQuery() {
      return fault === "expired" ? { state: "gaveUp" } : { state: "waiting", at: 1001 }
    },
    scheduler: {
      async runAfter(delay, _ref, args) {
        assert.equal(args.id, id)
        if ((fault === "schedule" && delay > 0) || (fault === "enqueue" && !delay)) throw error
      },
    },
  }
  const app = compose({
    modules: [{ name: "paper", actions: [order] }],
    ports: { now: () => 1, who: () => null, enqueue: errands(component, "again") },
    observe: tape.observe,
  })
  const deps = {
    component,
    clock: { now: () => 1 },
    again: "again",
    report: "report",
    observe: tape.observe,
    carriers: carriersFor(app.modules, [
      carrier(print, (_, { id: received }) => {
        assert.equal(received, id)
        if (fault === "carrier") throw error
        return "retry"
      }),
    ]),
  }
  return { tape, error, order: () => app.run(order, ctx, { input: {} }), send: () => carry(ctx, deps, id) }
}

test("Convex enqueue and delivery share a safe link without changing provider keys", async () => {
  const { tape, order, send } = transport()
  await order()
  await send()
  const { records } = tape.snapshot()
  const [call, attempt] = records
  assert.equal(attempt.kind, "delivery")
  assert.equal(attempt.outcome, "waiting")
  assert.equal(attempt.stage, "schedule")
  assert.equal(attempt.waitMs, 2000)
  assert.equal(attempt.job, call.links[0].job)
  assert(attempt.job)
  assert(!JSON.stringify(records).includes("SECRET"))
})

for (const fault of [
  "claim",
  "carrier",
  "report",
  "schedule",
  "enqueue",
  "early",
  "expired",
  "stale",
  "unknown",
]) {
  test("worker outcome at " + fault, async () => {
    const { tape, order, send, error } = transport(fault)
    if (fault === "enqueue") await assert.rejects(order(), (x) => x === error)
    else if (["early", "expired", "stale"].includes(fault)) await send()
    else if (fault === "unknown") await assert.rejects(send(), /no carrier/)
    else await assert.rejects(send(), (x) => x === error)
    const { records } = tape.snapshot()
    assert.equal(records.length, 1)
    const [row] = records
    assert.equal(row.outcome, { early: "early", expired: "gaveUp", stale: "stale" }[fault] ?? "threw")
    assert.equal(
      row.stage,
      { unknown: "carrier", early: "schedule", enqueue: "schedule", stale: "report", expired: "lookup" }[fault] ??
        fault,
    )
    assert.equal(
      row.kind,
      ["early", "expired", "claim"].includes(fault) ? "wake" : fault === "enqueue" ? "action" : "delivery",
    )
    if (fault === "schedule") assert.deepEqual([row.report, row.carrier, row.waitMs], ["done", "retry", 2000])
    if (fault === "unknown") assert.equal(row.name, null)
    assert(!JSON.stringify(row).includes("SECRET"))
  })
}
