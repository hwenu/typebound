import { test } from "node:test"
import assert from "node:assert/strict"
import { fields, job, permission, typebound, TypeboundError } from "typebound"
import { carrier, carriersFor } from "typebound/durable"
import { compare } from "typebound/testing"

const { action, compose } = typebound<{}>()
function revision({ change = false, opaque = false, extra = false, reverse = false } = {}) {
  const perm = permission(change ? "desk.issue" : "desk.read")
  const old = job("email", fields({ to: "string" }))
  const updated = job("email", fields({ recipient: "string" }))
  const email = change ? updated : old
  const input = opaque ? { parse: () => ({}) } : fields({})
  const reserve = action({
    name: "book.reserve",
    input,
    needs: perm,
    reads: () => null,
    refuse: change ? [] : [["borrowed", () => true]],
    effects: [email],
    change: () => [],
    receipt: fields({}),
  })
  const other = action({
    name: "book.new",
    input: fields({}),
    needs: "system",
    reads: () => null,
    refuse: [],
    effects: [],
    change: () => [],
    receipt: fields({}),
  })
  const list = extra ? [{ name: "extra", actions: [other] }] : []
  const modules = [...list, { name: "desk", actions: [reserve] }]
  const app = compose({
    modules: reverse ? modules.reverse() : modules,
    permissions: [perm],
    ports: { who: () => null, now: () => 1, may: () => ({ kind: "yes" }), enqueue: () => {} },
  })
  const registry = carriersFor(app.modules, [change ? carrier(updated, () => "done") : carrier(old, () => "done")])
  return app.describe({ format: "manifest", carriers: registry })
}

test("a change that passed the compiler would strand an existing queued message", () => {
  const before = revision(),
    after = revision({ change: true })
  const changes = compare(JSON.parse(JSON.stringify(before)), after)
  const severity = (path: string) => changes.find((row) => row.path === path)?.severity
  assert.equal(severity("job.email.payload.to"), "breaking")
  assert.equal(severity("job.email.payload.recipient"), "breaking")
  assert.equal(severity("action.book.reserve.refusals.borrowed"), "breaking")
  assert.equal(severity("action.book.reserve.needs"), "review")
  assert.deepEqual(changes, compare(before, after))
  assert.deepEqual(compare(before, before), [])
  const filtered = compare(before, { ...before, carriers: [] })
  assert(filtered.some((row) => row.path === "carrier.email" && row.severity === "breaking"))
})

test("comparison is directional, stable for independent module order and explicit about opacity", () => {
  const old = revision()
  const updated = revision({ extra: true })
  assert.deepEqual(compare(updated, revision({ extra: true, reverse: true })), [])
  assert(compare(old, updated).some((row) => row.path === "action.book.new" && row.severity === "additive"))
  assert(compare(updated, old).some((row) => row.path === "action.book.new" && row.severity === "breaking"))
  assert(
    compare(old, revision({ opaque: true })).some(
      (row) => row.path === "action.book.reserve.input" && row.severity === "unknown",
    ),
  )
  assert(compare(revision({ opaque: true }), revision({ opaque: true })).some((row) => row.severity === "unknown"))
})

test("bad and future manifest data never receives a compatibility verdict", () => {
  const base = revision()
  for (const input of [
    null,
    [],
    {},
    { ...base, version: 2 },
    { ...base, revision: "old" },
    { ...base, operations: [{}] },
    { ...base, operations: [] },
    { ...base, effects: [{ name: "email", kind: "job", payload: 42 }] },
    { ...base, carriers: ["other"] },
    { ...base, accidental: "SECRET" },
  ]) {
    assert.throws(() => compare(input, base), TypeboundError)
    assert.throws(() => compare(base, input), TypeboundError)
  }
})
