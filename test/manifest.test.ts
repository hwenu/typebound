import { test } from "node:test"
import assert from "node:assert/strict"
import { event, fields, job, permission, typebound, type Manifest } from "typebound"
import { carrier, carriersFor } from "typebound/durable"

const fail = (): never => {
  throw new Error("Inspection must not run application code")
}
const { action, view, when, guard, write, compose } = typebound<{}>()
const ports = { now: fail, who: fail, may: fail, enqueue: fail }
const book = fields({ title: "string", available: "boolean" })
const hold = permission("holds.place")
const held = event("books.held", book)
const mail = job("mail", fields({ to: "string" }))
const mark = write("books.mark", (_tx, _title: string) => {})
const reserve = action({
  name: "books.reserve",
  needs: hold,
  input: book,
  reads: fail,
  refuse: [
    ["full", fail, fail],
    ["late", fail],
  ],
  effects: [held, mark],
  receipt: fields({ until: "bigint" }),
  change: fail,
  result: fail,
})
const find = view({ name: "books.get", input: { parse: fail }, needs: "anyone", may: [reserve], show: fail })
const loans = { name: "loans", actions: [reserve], views: [find] }
const holds = {
  name: "holds",
  guards: [guard(held, "unavailable", fail)],
  reactions: [when(held, { effects: [mail], change: fail })],
}
const app = compose({ modules: [loans, holds], permissions: [hold], ports })
const read = () => app.describe({ format: "manifest" })

test("the installed catalogue is complete without executing callbacks or changing describe()", () => {
  const manifest: Manifest = read()
  assert.equal(manifest.version, 1)
  assert.match(manifest.revision, /^[a-z0-9-]+$/)
  assert.equal(manifest.history, false)
  assert.deepEqual(manifest.modules, ["holds", "loans"])
  assert.deepEqual(manifest.permissions, ["holds.place"])
  const shape = [
    { name: "available", type: "boolean", optional: false },
    { name: "title", type: "string", optional: false },
  ]
  assert.deepEqual(manifest.operations, [
    { name: "books.get", kind: "view", module: "loans", needs: "anyone", input: "opaque", may: ["books.reserve"] },
    {
      name: "books.reserve",
      kind: "action",
      module: "loans",
      needs: "holds.place",
      input: shape,
      rules: [
        { reason: "full", countable: true },
        { reason: "late", countable: false },
      ],
      effects: ["books.held", "books.mark"],
      receipt: [{ name: "until", type: "bigint", optional: false }],
      result: "opaque",
    },
  ])
  assert.deepEqual(manifest.effects, [
    { name: "books.held", kind: "event", payload: shape },
    { name: "books.mark", kind: "write" },
    { name: "mail", kind: "job", payload: [{ name: "to", type: "string", optional: false }] },
  ])
  assert.deepEqual(manifest.guards, [{ module: "holds", event: "books.held", index: 0, reason: "unavailable" }])
  assert.deepEqual(manifest.reactions, [{ module: "holds", event: "books.held", index: 0, effects: ["mail"] }])
  assert.equal(manifest.carriers, null)
  const carriers = carriersFor(app.modules, [carrier(mail, fail)])
  const bound = app.describe({ format: "manifest", carriers })
  assert.deepEqual(bound.carriers, ["mail"])
  assert.equal(bound.revision, manifest.revision)
  assert.deepEqual(JSON.parse(JSON.stringify(manifest)), manifest)
  assert.deepEqual(app.describe()[0]?.actions[0]?.refusals, ["full", "late", "unavailable"])
  assert(Object.isFrozen(manifest))
  assert(Object.isFrozen(manifest.operations[1]?.input))
  assert(Object.isFrozen(manifest.reactions[0]?.effects))
})

test("a manifest observes installed declarations and preserves semantic ordering", () => {
  const modules = [holds, loans]
  const copy = compose({ modules, permissions: [hold], ports })
  modules.pop()
  assert.deepEqual(copy.describe({ format: "manifest" }), read())
  const other = guard(held, "closed", fail)
  function build(first: boolean) {
    const guards = first ? [other, ...holds.guards] : [...holds.guards, other]
    return compose({ modules: [loans, { ...holds, guards }], permissions: [hold], ports }).describe({
      format: "manifest",
    })
  }
  assert.notEqual(build(true).revision, build(false).revision)
  assert.deepEqual(
    build(false).guards.map((g) => g.reason),
    ["unavailable", "closed"],
  )
})

test("repeated permission hints remain readable in both formats", async () => {
  const { coverage } = await import("typebound/testing")
  const summary = view({ name: "summary", needs: "anyone", input: book, show: fail, may: [reserve, reserve] })
  const installed = compose({ modules: [{ ...loans, views: [summary] }], permissions: [hold], ports })
  const manifest = installed.describe({ format: "manifest" })
  const listing = manifest.operations.find((o) => o.kind === "view")
  assert.deepEqual(listing?.may, ["books.reserve"])
  assert.deepEqual(installed.describe()[0]?.views[0]?.may, ["books.reserve", "books.reserve"])
  assert.equal(coverage(manifest, { records: [], dropped: 0 }).evidence, "complete")
})
