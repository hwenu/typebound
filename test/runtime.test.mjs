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

test("the public module list and the running program share one immutable snapshot", async () => {
  const extra = when(loans, { effects: [], change: () => [] })
  const no = guard(loans, "blocked", () => true)
  const listing = typebound().view({ name: "desk.list", needs: "anyone", input: book, show: () => "open" })
  const original = { name: "desk", actions: [checkout], views: [listing], guards: [no], reactions: [extra] }
  const modules = [original]
  const app = compose({ modules, ports })
  modules.pop()
  original.name = "changed"
  for (const list of [original.actions, original.views, original.guards, original.reactions]) list.length = 0
  assert.equal(app.modules.length, 1)
  const installed = app.modules[0]
  assert.equal(installed.name, app.describe()[0].module)
  assert.equal(installed.actions[0], checkout)
  assert.equal(installed.views[0], listing)
  assert.equal(installed.guards[0], no)
  assert.equal(installed.reactions[0], extra)
  for (const value of [
    app.modules,
    installed,
    installed.actions,
    installed.views,
    installed.guards,
    installed.reactions,
  ])
    assert.ok(Object.isFrozen(value))
  assert.equal(await app.look(listing, null, { input: { id: "b" } }), "open")
  assert.deepEqual(await app.run(checkout, null, { input: { id: "b" } }), { kind: "refused", because: "blocked" })
})

test("named permissions cannot be confused with structural access rules", () => {
  for (const name of ["anyone", "yourself", "membership", "system"])
    assert.throws(() => permission(name), { name: "TypeboundError", code: "composition" })
  assert.equal(permission("staff.system").name, "staff.system")
})

test("host methods keep their receiver and retry behavior cannot drift after composition", async () => {
  class Store {
    rows = new Map()
    terms(_, name, input) {
      return name + input.id
    }
    find(_, { request }) {
      return this.rows.get(request) ?? null
    }
    add(_, line) {
      this.rows.set(line.request, line)
    }
  }
  class Host {
    time = 0
    history = new Store()
    who() {
      return null
    }
    now() {
      return ++this.time
    }
  }
  const host = new Host()
  const app = compose({ modules: [desk], ports: host })
  const call = { request: "1", input: { id: "a" } }
  assert.equal((await app.run(checkout, null, call)).kind, "done")
  host.history.find = () => null
  host.history = new Store()
  assert.equal((await app.run(checkout, null, call)).kind, "already")
  assert.equal(host.time, 2)
})

test("incomplete host ports fail during composition before a request can arrive", () => {
  for (const broken of [{}, { ...ports, now: 0 }, { ...ports, may: true }, { ...ports, history: { find() {} } }])
    assert.throws(() => compose({ modules: [desk], ports: broken }), {
      name: "TypeboundError",
      code: "composition",
    })
})

test("an undeclared step cannot run before checking the full plan", async () => {
  let writes = 0
  const step = typebound().write("book.record", () => {
    writes++
  })
  const op = action({ ...config, change: () => [step({})] })
  const app = compose({ modules: [{ name: "desk", actions: [op] }], ports })
  await assert.rejects(app.run(op, null, { input: { id: "a" } }), /Undeclared effect/)
  assert.equal(writes, 0)
})

test("a stored receipt prevents a second write even if the original reply was lost", async () => {
  let writes = 0
  const previous = { action: checkout.name, scope: "", at: 1, kind: "done", terms: "same", receipt: {} }
  const history = {
    find: () => previous,
    terms: () => "same",
    add: () => {
      writes++
    },
  }
  const app = compose({ modules: [desk], ports: { ...ports, history } })
  const answer = await app.run(checkout, null, { request: "r", input: { id: "1" } })
  assert.equal(writes, 0, "receipt written twice")
  assert.equal(answer.kind, "already")
})
