import test from "node:test"
import assert from "node:assert/strict"
import { v } from "convex/values"
import { mutationGeneric, queryGeneric } from "convex/server"
import { args, operations, bind } from "typebound/convex"
import { fields, TypeboundError } from "typebound"

const { action, view, compose } = operations
const send = action({
  name: "desk.send",
  input: args({ id: v.string() }),
  needs: "yourself",
  reads: (_, { input }) => input.id,
  refuse: [["empty", ({ facts }) => !facts]],
  effects: [],
  change: () => [],
  receipt: fields({}),
})
const show = view({
  name: "desk.show",
  input: args({ id: v.string() }),
  needs: "anyone",
  show: (_, { input }) => input.id,
})
const app = compose({
  modules: [{ name: "desk", actions: [send], views: [show] }],
  ports: { who: () => "u", now: () => 1 },
})
const kit = bind(app)
export const dispatch = mutationGeneric(kit.action(send))
export const lookup = queryGeneric(kit.view(show))
type Errors = Extract<Awaited<ReturnType<ReturnType<typeof make>["handler"]>>, { kind: "refused" }>["because"]
function make() {
  return kit.action(send)
}
const reason: Errors = "empty"
// @ts-expect-error the adapter preserves exact refusal types
const wrong: Errors = "nope"
test("the Convex adapter keeps validators and refusal types on both sides", () => {
  assert.equal(reason, "empty")
  assert.equal(wrong, "nope")
  assert.equal(kit.action(send).args.input.fields.id.kind, "string")
  assert.equal(kit.view(show).args.input.fields.id.kind, "string")
  assert.throws(() => send.input.parse({ id: 2 }), TypeboundError)
})

import { makeFunctionReference, type FunctionReference, type FunctionArgs } from "convex/server"
import { mutationStep } from "typebound/convex"
import { save } from "typebound"

const ref = makeFunctionReference<"mutation", { id: string }, { id: string }>("catalog:reserve")
const reserve = mutationStep("reserve", ref)
const hold = action({
  name: "desk.hold",
  needs: "yourself",
  input: args({ id: v.string() }),
  reads: () => null,
  refuse: [],
  effects: [reserve],
  change: ({ input }) => [save(reserve(input))],
  receipt: fields({ id: "string" }),
})
const second = compose({ modules: [{ name: "desk", actions: [hold] }], ports: { who: () => "a", now: () => 1 } })
const scoped = bind(second, { args: { library: v.optional(v.string()) }, scope: (a) => a.library })
const def = scoped.action(hold)
export const makeHold = mutationGeneric(def)
test("context fields survive binding", () => {
  assert.equal(def.args.library.kind, "string")
})
type Caller = FunctionReference<
  "mutation",
  "public",
  Parameters<typeof def.handler>[1],
  Awaited<ReturnType<typeof def.handler>>
>
export const sample: FunctionArgs<Caller> = { input: { id: "a" }, library: "east" }
// @ts-expect-error mutation arguments cannot drift from the generated reference
reserve({ noSuchField: 2 })
