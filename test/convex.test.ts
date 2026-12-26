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

const worker = action({
  name: "desk.worker",
  needs: "system",
  input: args({ id: v.string() }),
  reads: () => null,
  refuse: [],
  effects: [],
  change: () => [],
  receipt: fields({}),
})
const durable = compose({
  modules: [{ name: "desk", actions: [send, worker] }],
  ports: {
    who: () => "mira",
    now: () => 8,
    history: { terms: () => "terms", find: () => null, add: () => {} },
  },
})
const tracked = bind(durable)
const work = tracked.system(worker)
const trackedSend = tracked.action(send)
test("both Convex mutation paths reflect the configured history port", () => {
  assert.equal(trackedSend.args.request.isOptional, "required")
  assert.equal(work.args.request.isOptional, "required")
  assert.equal(Object.hasOwn(def.args, "request"), false)
  assert.equal(durable.tracksRequests, true)
  assert.equal(app.tracksRequests, false)
})
type DurableArgs = Parameters<typeof trackedSend.handler>[1]
export const withRequest: DurableArgs = { request: "r1", input: { id: "1" } }
// @ts-expect-error history-backed mutations require a request
export const missingRequest: DurableArgs = { input: { id: "1" } }
// @ts-expect-error no history is mounted
export const extraRequest: Parameters<typeof def.handler>[1] = { request: "r1", input: { id: "1" } }

export function rejectInvalidBindings() {
  // @ts-expect-error a system declaration needs an internal binding
  tracked.action(worker)
  // @ts-expect-error the public operation cannot use the privileged path
  tracked.system(send)
}

test("the manifest preserves simple Convex types and treats custom parsers and literals as opaque", () => {
  const first = view({
    name: "fields",
    needs: "anyone",
    input: args({ amount: v.int64(), note: v.optional(v.string()), read: v.float64() }),
    show: () => null,
  })
  const second = view({
    name: "literal",
    needs: "anyone",
    input: args({ value: v.literal("NEVER_EXPORT_THIS") }),
    show: () => null,
  })
  const third = view({
    name: "custom",
    needs: "anyone",
    input: args({ value: v.string() }, fields({ value: "string" })),
    show: () => null,
  })
  const manifest = compose({
    modules: [{ name: "sample", views: [first, second, third] }],
    ports: { who: () => null, now: () => 1 },
  }).describe({ format: "manifest" })
  assert.deepEqual(
    manifest.operations.map((op) => op.input),
    [
      "opaque",
      [
        { name: "amount", type: "int64", optional: false },
        { name: "note", type: "string", optional: true },
        { name: "read", type: "number", optional: false },
      ],
      "opaque",
    ],
  )
  assert(!JSON.stringify(manifest).includes("NEVER_EXPORT_THIS"))
})
