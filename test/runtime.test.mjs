import test from "node:test"
import { strict as assert } from "node:assert"
import { event, fields, permission, typebound } from "typebound"
const { action, compose, guard, when } = typebound()
const book = fields({ id: "string" })
const loans = event("loans.issue", book)
const config = {
  name: "loan.issue",
  input: book,
  receipt: fields({}),
  needs: "anyone",
  reads: () => null,
  effects: [loans],
  refuse: [],
  change: ({ input }) => [loans.emit(input)],
}
const checkout = action(config)
const desk = { name: "desk", actions: [checkout] }
const ports = { who: () => null, now: () => 42 }
test("plain JavaScript declarations also fail before service starts", () => {
  assert.throws(() => compose({ modules: [{ ...desk, actions: [checkout, checkout] }], ports }), /Duplicate/)
  assert.throws(
    () => compose({ modules: [{ ...desk, actions: [action({ ...config, needs: "loan.borow" })] }], ports }),
    /permission/,
  )
  const unregistered = permission("loans.issue")
  assert.throws(
    () => compose({ modules: [{ ...desk, actions: [action({ ...config, needs: unregistered })] }], ports }),
    /permission/,
  )
  const other = event("loans.issue", book)
  for (const e of [other, event("loans.isssue", book)]) {
    const bad = guard(e, "reserved", () => false)
    assert.throws(() => compose({ modules: [desk, { name: "holds", guards: [bad] }], ports }), /matching emitter/)
  }
})
test("follow-ups cannot start event chains, even for JS consumers", async () => {
  const rule = when(loans, { effects: [loans], change: ({ payload }) => [loans.emit(payload)] })
  assert.throws(() => compose({ modules: [desk, { name: "holds", reactions: [rule] }], ports }), /reaction/i)
})

test("editing source objects cannot silently change installed declarations", async () => {
  const spec = { ...config }
  const op = action(spec)
  const modules = [{ name: "desk", actions: [op] }]
  const app = compose({ modules, ports: { ...ports } })
  spec.change = () => {
    throw Error("changed")
  }
  modules.length = 0
  assert.equal(app.describe()[0].module, "desk")
  assert.deepEqual(await app.run(op, null, { input: { id: "copy" } }), { kind: "done" })
})

test("a signed-in caller cannot become the system or replay its receipt", async () => {
  const task = action({ ...config, needs: "system" })
  const modules = [{ name: "desk", actions: [task] }]
  const call = { input: { id: "s1" } }
  const worker = compose({ modules, ports })
  assert.deepEqual(await worker.system(task, null, call), { kind: "done" })
  await assert.rejects(worker.run(task, null, call), /Wrong entry point/)
  for (const person of ["user", "system"]) {
    const other = compose({
      modules,
      ports: {
        ...ports,
        who: () => person,
        history: {
          find: () => assert.fail("cannot reach history"),
          terms: () => assert.fail("cannot reach terms"),
          add: () => assert.fail("cannot save"),
        },
      },
    })
    assert.deepEqual(await other.system(task, null, { ...call, request: "r1" }), {
      kind: "denied",
      needs: "system",
      ask: [],
    })
  }
})
