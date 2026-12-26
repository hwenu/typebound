import test from "node:test"
import { strict as assert } from "node:assert"
import { fields, job, typebound, TypeboundError, observerStats } from "typebound"
import { memory, memoryObserver } from "typebound/testing"

const { action, compose, guard, view, when, write } = typebound()

test("pending, rejected, throwing and mutating observers cannot change the transaction or returned value", async () => {
  const late = new Promise(() => {})
  for (const observe of [
    () => {
      throw Error("offline")
    },
    async () => {
      throw Error("offline")
    },
    () => late,
    (row) => {
      row.steps[0].name = "other"
    },
    () => ({
      get then() {
        throw Error("malformed")
      },
    }),
  ]) {
    const db = memory({ n: 0 })
    const add = write("items.add", (tx) => {
      tx.data.n++
    })
    const op = action({
      name: "items.new",
      needs: "anyone",
      input: fields({}),
      reads: () => null,
      refuse: [],
      effects: [add],
      change: () => [add()],
      receipt: fields({}),
    })
    const app = compose({
      modules: [{ name: "items", actions: [op] }],
      observe,
      correlate: () => {
        throw Error("id")
      },
      timer: () => {
        throw Error("clock")
      },
      ports: { ...db.ports, who: () => null, now: () => 100 },
    })
    for (let i = 0; i < 40; i++)
      assert.deepEqual(await db.transaction((tx) => app.run(op, tx, { input: {}, request: String(i) })), {
        kind: "done",
      })
    const state = db.snapshot()
    assert.equal(state.data.n, 40)
    assert.equal(state.history.length, 40)
    await new Promise((resolve) => setImmediate(resolve))
    const stats = observerStats(observe)
    assert.equal(stats.attempts, 40)
    if (stats.pending) assert.deepEqual(stats, { attempts: 40, failed: 0, pending: 16, dropped: 24 })
    else assert.equal(stats.failed, 40)
  }
})

test("capture bounds, snapshots, resets and concurrent readers stay local", async () => {
  const item = view({
    name: "items.show",
    input: fields({ id: "number" }),
    needs: "anyone",
    show: async (_, { input }) => (input.id % 2 ? null : { id: input.id }),
  })
  const run = async (tape) => {
    const app = compose({
      modules: [{ name: "items", views: [item] }],
      observe: tape.observe,
      ports: { who: () => null, now: () => 1 },
    })
    await Promise.all(Array.from({ length: 50 }, (_, id) => app.look(item, {}, { input: { id } })))
    return tape.snapshot()
  }
  const a = memoryObserver({ limit: 50 }),
    b = memoryObserver({ limit: 3 })
  const [first, second] = await Promise.all([run(a), run(b)])
  assert.equal(first.records.filter((r) => r.outcome === "shown").length, 25)
  assert.equal(first.dropped, 0)
  assert.equal(new Set(first.records.map((r) => r.sequence)).size, 50)
  assert.equal(second.records.length, 3)
  assert.equal(second.dropped, 47)
  b.reset()
  assert.deepEqual(b.snapshot(), { records: [], dropped: 0 })
  assert.equal(second.records.length, 3)
  assert.equal(a.snapshot().records.length, 50)
  assert.throws(() => memoryObserver({ limit: -1 }), TypeboundError)
  assert.throws(() => second.records.pop(), TypeError)
})

test("only installed names and validated codes can reach a record, even on exceptional paths", async () => {
  const tape = memoryObserver()
  const evil = new TypeboundError("SECRET-code", "SECRET-message")
  const item = view({
    name: "item",
    input: fields({}),
    needs: "anyone",
    show: () => {
      throw evil
    },
  })
  const app = compose({
    modules: [{ name: "items", views: [item] }],
    observe: tape.observe,
    ports: { who: () => null, now: () => 0 },
  })
  assert.throws(() => app.look({ ...item, name: "SECRET-unknown" }, {}, { input: {} }), TypeboundError)
  await assert.rejects(app.look(item, {}, { input: {} }), (e) => e === evil)
  await assert.rejects(app.look(item, {}, { input: { field: "SECRET-input" } }), TypeboundError)
  const { records } = tape.snapshot()
  assert.deepEqual(
    records.map((r) => [r.name, r.stage, r.error]),
    [
      [null, "entry", "composition"],
      ["item", "show", "unknown"],
      ["item", "input", "schema"],
    ],
  )
  assert(!JSON.stringify(records).includes("SECRET"))
})

test("a forged plan name cannot leak, even when a legitimate step token is reused", async () => {
  const out = job("items.send", fields({}))
  const task = out.enqueue({})
  const op = action({
    name: "items.new",
    needs: "anyone",
    input: fields({}),
    reads: () => null,
    refuse: [],
    effects: [out],
    change: () => [{ ...task, source: { ...task.source, name: "SECRET-job" } }],
    receipt: fields({}),
  })
  const tape = memoryObserver()
  const jobs = []
  const app = compose({
    modules: [{ name: "items", actions: [op] }],
    observe: tape.observe,
    ports: {
      who: () => null,
      now: () => 1,
      enqueue: (_, job) => {
        jobs.push(job.name)
      },
    },
  })
  await assert.rejects(app.run(op, {}, { input: {} }), (e) => e.code === "plan")
  assert.deepEqual(jobs, [])
  assert(!JSON.stringify(tape.snapshot()).includes("SECRET"))
})

test("every interrupted stage preserves the exact thrown value and rolls back with and without a sink", async () => {
  const { event } = await import("typebound")
  const signal = event("newItem", fields({}))
  const send = job("send", fields({}))
  const error = new Error("SECRET-error")
  for (const stage of [
    "input",
    "identity",
    "history",
    "policy",
    "context",
    "reads",
    "rule",
    "plan",
    "guard",
    "write",
    "receipt",
    "file",
    "reaction",
    "enqueue",
    "record",
    "result",
  ]) {
    const tape = memoryObserver()
    const fail = (where) => {
      if (where === stage) throw error
    }
    const mark = write("items.mark", (tx) => {
      tx.data.n++
      fail("write")
      return {}
    })
    const op = action({
      name: "items.new",
      needs: "membership",
      input: {
        parse() {
          fail("input")
          return {}
        },
      },
      reads: () => fail("reads"),
      refuse: [
        [
          "alreadyUsed",
          () => {
            fail("rule")
            return false
          },
        ],
      ],
      effects: [mark, signal],
      change: () => {
        fail("plan")
        return [{ ...mark(), kind: "save" }, signal.emit({})]
      },
      receipt: {
        parse() {
          fail("receipt")
          return {}
        },
      },
      file: () => {
        fail("file")
        return "SECRET-file"
      },
      result: () => {
        fail("result")
        return {}
      },
    })
    const listener = when(signal, {
      effects: [send],
      change: () => {
        fail("reaction")
        return [send.enqueue({})]
      },
    })
    const veto = guard(signal, "veto", () => {
      fail("guard")
      return false
    })
    const modules = [{ name: "items", actions: [op], reactions: [listener], guards: [veto] }]
    for (const observe of [
      undefined,
      tape.observe,
      () => {
        throw Error("masked")
      },
    ]) {
      const db = memory({ n: 0 })
      const app = compose({
        modules,
        observe,
        ports: {
          who: () => {
            fail("identity")
            return "SECRET-person"
          },
          now: () => {
            fail("context")
            return 1
          },
          may: () => {
            fail("policy")
            return { kind: "yes" }
          },
          history: {
            ...db.ports.history,
            find: () => {
              fail("history")
              return null
            },
            add(tx, row) {
              db.ports.history.add(tx, row)
              fail("record")
            },
          },
          enqueue(tx, job) {
            db.ports.enqueue(tx, job)
            fail("enqueue")
          },
        },
      })
      await assert.rejects(
        db.transaction((tx) => app.run(op, tx, { input: {}, scope: "SECRET-org", request: "SECRET-intent" })),
        (e) => e === error,
      )
      assert.deepEqual(db.snapshot(), { data: { n: 0 }, jobs: [], history: [] })
    }
    const { records } = tape.snapshot()
    assert.equal(records.length, 1)
    const [row] = records
    assert.deepEqual([row.stage, row.outcome, row.error], [stage, "threw", "unknown"])
    if (["guard", "reaction", "write", "enqueue", "rule"].includes(stage)) assert.equal(row.steps.at(-1).failed, 1)
    assert(!JSON.stringify(row).includes("SECRET"))
  }
})

test("bounded step counts aggregate repeated work and preserve incomplete evidence", async () => {
  const tape = memoryObserver()
  const task = job("print", fields({}))
  const op = action({
    name: "printAll",
    needs: "anyone",
    input: fields({}),
    reads: () => null,
    refuse: [],
    effects: [task],
    change: () => Array.from({ length: 100 }, () => task.enqueue({})),
    receipt: fields({}),
  })
  let count = 0
  const app = compose({
    modules: [{ name: "items", actions: [op] }],
    observe: tape.observe,
    ports: {
      who: () => null,
      now: () => 1,
      enqueue: () => {
        count++
      },
    },
  })
  await app.run(op, {}, { input: {} })
  const [row] = tape.snapshot().records
  assert.equal(count, 100)
  assert.deepEqual(row.steps, [{ name: "print", kind: "job", attempted: 100, completed: 100, failed: 0 }])
  assert.equal(row.links.length, 32)
  assert(row.links.every((link) => link.job === null))
  assert.equal(row.truncated, 68)
  assert.equal(row.history, "disabled")
})

test("reusing a reaction declaration in two modules preserves both origins", async () => {
  const { event } = await import("typebound")
  const signal = event("held", fields({}))
  const listener = when(signal, { effects: [], change: () => [] })
  const op = action({
    name: "reserve",
    needs: "anyone",
    input: fields({}),
    reads: () => null,
    refuse: [],
    effects: [signal],
    change: () => [signal.emit({})],
    receipt: fields({}),
  })
  const tape = memoryObserver()
  const app = compose({
    modules: [
      { name: "desk", actions: [op], reactions: [listener] },
      { name: "shelf", reactions: [listener] },
    ],
    observe: tape.observe,
    ports: { who: () => null, now: () => 1 },
  })
  await app.run(op, {}, { input: {} })
  assert.deepEqual(
    tape
      .snapshot()
      .records[0].steps.filter((s) => s.kind === "reaction")
      .map((s) => s.module),
    ["desk", "shelf"],
  )
})

test("async diagnostic metadata is discarded without leaking a rejection", async () => {
  const tape = memoryObserver()
  const item = view({ name: "desk.view", needs: "anyone", input: fields({}), show: () => ({ ok: true }) })
  const invalid = async () => {
    throw Error("SECRET")
  }
  const app = compose({
    modules: [{ name: "desk", views: [item] }],
    ports: { who: () => null, now: () => 1 },
    observe: tape.observe,
    timer: invalid,
    correlate: invalid,
  })
  assert.deepEqual(await app.look(item, {}, { input: {} }), { ok: true })
  await new Promise((resolve) => setImmediate(resolve))
  const [row] = tape.snapshot().records
  assert.equal(row.durationMs, undefined)
  assert(!JSON.stringify(row).includes("SECRET"))
})
