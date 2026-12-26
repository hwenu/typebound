import { test } from "node:test"
import assert from "node:assert/strict"
import { fields, TypeboundError } from "typebound"

test("flat records reject missing, extra, inherited and mistyped fields", () => {
  const book = fields({ id: "string", pages: "number" })
  const valid = { id: "one", pages: 33 }
  assert.deepEqual(book.parse(valid), valid)
  for (const value of [
    null,
    [],
    { id: "one" },
    { ...valid, token: "x" },
    { id: 0, pages: 1 },
    Object.create(valid),
  ]) {
    assert.throws(() => book.parse(value), TypeboundError)
  }
})

test("event and job factories validate payloads even for JavaScript callers", async () => {
  const { event, job } = await import("typebound")
  const title = fields({ id: "string" })
  const checkout = event("book.checkout", title)
  assert.deepEqual(checkout.emit({ id: "one" }).payload, { id: "one" })
  const extra = { id: "one", hidden: "x" }
  assert.throws(() => checkout.emit(extra), TypeboundError)
  assert.throws(() => job("mail", title).enqueue(extra), TypeboundError)
})

test("a graph is a snapshot of reachable, unambiguous edges", async () => {
  const { machine } = await import("typebound")
  const next = ["loaned"]
  const graph = machine({ name: "copy", initial: "available", states: { available: next, loaned: ["available"] } })
  next.push("available")
  assert.deepEqual(graph.transition("available", "loaned"), { kind: "allowed", from: "available", to: "loaned" })
  assert.equal(graph.transition("available", "available").kind, "illegal")
  for (const states of [{ a: ["b"] }, { a: ["a", "a"] }, { b: [] }, { a: [], b: [] }]) {
    assert.throws(() => machine({ name: "bad", initial: "a", states }), TypeboundError)
  }
})
