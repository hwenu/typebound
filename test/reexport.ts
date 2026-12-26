import { fields, typebound, job } from "typebound"
import { carrier, carriersFor } from "typebound/durable"
import { memory, type MemoryTx } from "typebound/testing"
type State = { x: number }
export const db = memory<State>({ x: 0 })
export const print = job("print", fields({ id: "string" }))
const { action, compose } = typebound<MemoryTx<State>>()
export const op = action({
  name: "x",
  needs: "anyone",
  reads: () => null,
  effects: [print],
  change: ({ input }) => [print.enqueue(input)],
  receipt: fields({}),
  refuse: [],
  input: fields({ id: "string" }),
})
export const app = compose({
  modules: [{ name: "lib", actions: [op] }],
  ports: { who: () => null, now: () => 0, ...db.ports },
})
export const registry = carriersFor(app.modules, [carrier(print, async () => "done")])
export const show = typebound<MemoryTx<State>>().view({
  name: "book",
  needs: "yourself",
  input: fields({}),
  show: () => ({}),
  may: [op],
})
export const read = typebound<MemoryTx<State>>().write("write", (ctx, _args: {}) => ctx.data)
export const board = compose({
  modules: [{ name: "loans", actions: [op], views: [show] }],
  ports: { who: () => "reader", now: () => 100, ...db.ports },
})
