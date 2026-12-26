// Compile only. Each rejected expression is an independent public API guarantee.
import { event, fields, job, permission, save, typebound, type Reasons } from "typebound"
type Catalog = { titles: string[] }
const { action, view, write, guard, when, compose } = typebound<Catalog>()
const borrow = permission("loans.borrow")
const pick = fields({ id: "string" })
const out = event("loans.out", pick)
const send = job("notify", pick)
const take = write("take", (books, id: string) => {
  books.titles.push(id)
  return { id }
})
const missing = write("missing", () => ({}))
const checkout = action({
  name: "loans.checkout",
  needs: borrow,
  input: pick,
  receipt: pick,
  reads: (db, { input }) => db.titles.includes(input.id),
  refuse: [["unavailable", ({ facts }) => !facts]],
  effects: [take, out, send],
  change: ({ input }) => [save(take(input.id)), out.emit(input), send.enqueue(input)],
})
const blocked = guard(out, "reserved", (_, { payload }) => payload.id === "x")
const loans = { name: "loans", actions: [checkout], guards: [blocked] }
const ports = {
  who: () => "reader",
  now: () => 5,
  may: (): { kind: "yes" } => ({ kind: "yes" }),
  enqueue: () => {},
}
const app = compose({ modules: [loans], permissions: [borrow], ports })
const store = { titles: [] }
const check = app.run(checkout, store, { input: { id: "ok" } })
type All = Extract<Awaited<typeof check>, { kind: "refused" }>["because"]
type Assert<T extends true> = T
type Equal<A, B> = [A, B] extends [B, A] ? true : false
export type Test = [
  Assert<Equal<Reasons<typeof checkout>, "unavailable">>,
  Assert<Equal<All, "unavailable" | "reserved">>,
  Assert<Equal<Extract<Awaited<typeof check>, { kind: "done" | "already" }>["id"], string>>,
]
// @ts-expect-error a number cannot stand in for the book ID
out.emit({ id: 3 })
// @ts-expect-error subscribe using the event, never a string
when("loans.ouut", { effects: [], change: () => [] })
// @ts-expect-error inferred payload cannot be reinterpreted as a number
guard(out, "bad", (_, { payload }: { payload: { id: number } }) => payload.id > 2)
// @ts-expect-error permission names must be declared tokens
view({ name: "x.bad", input: pick, needs: "loans.borow", show: () => true })
// @ts-expect-error missing permission registration
compose({ modules: [loans], ports })
// @ts-expect-error duplicate action in a literal module
compose({ modules: [{ name: "loans", actions: [checkout, checkout] }], permissions: [borrow], ports })
// @ts-expect-error duplicate module
compose({ modules: [{ name: "x" }, { name: "x" }], permissions: [borrow], ports })
// @ts-expect-error wrong action input
app.run(checkout, store, { input: { id: 4 } })
// @ts-expect-error wrong job payload
send.enqueue({ id: false })
action({
  name: "x.one",
  input: pick,
  needs: "anyone",
  reads: () => null,
  refuse: [],
  effects: [],
  // @ts-expect-error change references a write absent from effects
  change: () => [take("b")],
  receipt: fields({}),
})
action({
  name: "x.two",
  input: pick,
  needs: "anyone",
  reads: () => null,
  refuse: [],
  effects: [missing],
  // @ts-expect-error missing ID in the saved value
  change: () => [save(missing(null))],
  receipt: pick,
})
// @ts-expect-error reactions cannot emit events
when(out, { effects: [out], change: () => [out.emit({ id: "a" })] })

// @ts-expect-error a request ID requires a history port
app.run(checkout, store, { input: { id: "ok" }, request: "r1" })
const audited = compose({
  modules: [loans],
  permissions: [borrow],
  ports: { ...ports, history: { terms: () => "abc", find: () => null, add: () => {} } },
})
// @ts-expect-error a history-backed operation requires a request ID
audited.run(checkout, store, { input: { id: "ok" } })

const orphan = event("loans.orphan", pick)
const stray = guard(orphan, "held", () => true)
const late = when(orphan, { effects: [take], change: ({ payload }) => [take(payload.id)] })
// @ts-expect-error a guard requires an installed emitter
compose({ modules: [{ name: "orphan", guards: [stray] }], ports })
// @ts-expect-error a reaction requires an installed emitter
compose({ modules: [loans, { name: "bad", reactions: [late] }], permissions: [borrow], ports })
const noPolicy = { who: ports.who, now: ports.now, enqueue: ports.enqueue }
// @ts-expect-error an action behind a permission needs a policy
compose({ modules: [loans], permissions: [borrow], ports: noPolicy })
const noQueue = { who: ports.who, now: ports.now, may: ports.may }
// @ts-expect-error a declared job requires a queue
compose({ modules: [loans], permissions: [borrow], ports: noQueue })
const ready = event("loans.ready", fields({}))
// @ts-expect-error an empty event has no payload fields
ready.emit({ hidden: true })

import { machine } from "typebound"
// @ts-expect-error a literal graph cannot refer to an undeclared state
machine({ name: "loan", initial: "out", states: { out: ["returned"] } })
const publicView = view({ name: "ok.view", needs: "anyone", input: pick, show: () => 1 })
const read = compose({ modules: [{ name: "lookup", views: [publicView] }], ports })
// @ts-expect-error views never issue receipts
read.look(publicView, store, { input: { id: "1" }, request: "r1" })
export type SingleDone = Assert<Equal<Extract<Awaited<typeof check>, { kind: "done" }>["id"], string>>
// @ts-expect-error system is a structural gate, never a policy permission
permission("system")
for (const installed of app.modules) {
  // @ts-expect-error the composed module inventory cannot be renamed
  installed.name = "changed"
  // @ts-expect-error the installed action list cannot be edited
  installed.actions.pop()
}

import { carrier as worker } from "typebound/durable"
const parcel = job("post.parcel", fields({ weight: "number" }))
worker(parcel, (_ctx, { payload }) => {
  // @ts-expect-error wrong field on delivered job
  payload.address
  return "done"
})
// @ts-expect-error incompatible delivery payload
worker(parcel, (_ctx, { payload }: { payload: { weight: string } }) => "done")
// @ts-expect-error invalid delivery outcome
worker(parcel, () => "ignored")
