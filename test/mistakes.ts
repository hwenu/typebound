// Every mistake below must fail to compile. test/mistakes.mjs checks that each one does,
// on its own line, and that nothing else in this file fails.
import { app, create, error, event, group, id, integer, list, machine, match, on, onEach, operation, optional, outside, person, read, record, role, start, system, text, thing, time, unique, type Asking, type Work } from "typebound"
import { connect } from "typebound/client"
import { serve } from "typebound/convex"
import { memory } from "typebound/memory"
import { billing } from "./support/billing.ts"
import { factory, manager, reviewer, worker, WroteIt, RunApproved, RunOpened, RunRejected, TaskPlanned, launch, Run, Task, run, task, spend, runStates as states } from "../examples/workflow/app.ts"

declare const db: ReturnType<typeof memory>
declare const live: ReturnType<typeof start<typeof factory>>
const bo = live.as({ id: "bo", roles: ["reviewer"] })
const { reject, ...withoutReject } = run.about.operations

// mistake: a move that leads to a state that doesn't exist
machine({ new: { open: "opne" }, open: {} })
// mistake: a move with no operation
thing(Run, { states, operations: withoutReject })
// mistake: an operation no state allows
thing(Run, { states, operations: { ...run.about.operations, skip: reject } })
// mistake: an operation that belongs to another thing
thing(Run, { states, operations: { ...run.about.operations, reject: task.cancel } })
// mistake: an operation where a new thing should be made
thing(Run, { states, operations: { ...run.about.operations, open: reject } })
// mistake: an event about a field that doesn't exist
event("X", Run, ["nope"])
// mistake: an operation with no event
operation(Run, { does: "x", who: reviewer })
// mistake: an operation that says nobody may ask
operation(Run, { does: "x", emits: RunApproved })
// mistake: an event about something else
operation(Run, { does: "x", who: reviewer, emits: TaskPlanned })
// mistake: only the person named in a field that isn't a person
operation(Run, { does: "x", who: reviewer.namedIn("cost"), emits: RunApproved })
// mistake: setting a field the thing doesn't keep
operation(Run, { does: "x", who: reviewer, sets: { nope: "work" }, emits: RunApproved })
// mistake: copying input that was never asked for
operation(Run, { does: "x", who: reviewer, sets: { why: "input" }, emits: RunApproved })
// mistake: copying input of the wrong kind
operation(Run, { does: "x", who: reviewer, input: { why: integer }, sets: { why: "input" }, emits: RunApproved })
// mistake: putting a person where a number goes
operation(Run, { does: "x", who: reviewer, sets: { cost: "actor" }, emits: RunApproved })
// mistake: a new thing with a field left empty
create(Run, { does: "x", who: manager, input: { task: id("task") }, sets: { task: "input", worker: "actor" }, emits: RunOpened })
// mistake: an error whose rule leaves out a detail
WroteIt.when(({ run }: Asking<typeof Run>) => run.cost > 1 && {})
// mistake: a rule that looks at input the operation doesn't take
operation(Run, { does: "x", who: reviewer, refuse: [WroteIt.when(({ input }: Asking<typeof Run, { by: string }>) => ({ worker: input.by }))], emits: RunApproved })
// mistake: showing a field that doesn't exist
read(Run, { does: "x", who: reviewer, shows: ["nope"] })
// mistake: an outside call with no plan for silence
outside(Run, { does: "x", after: RunOpened, gives: { sandbox: text }, within: 1, ifUnsure: "look", worked: run.about.operations.begin, refused: run.about.operations.fail })
// mistake: an outside call that can't supply what the next move needs
outside(Run, { does: "x", after: RunOpened, within: 1, ifUnsure: "look", worked: run.about.operations.begin, refused: run.about.operations.fail, noAnswer: run.about.operations.lose })
// mistake: an event that can't say which thing to change
on(RunRejected, task.finish)
// mistake: an event that doesn't carry the input the next operation needs
on(RunApproved, task.spend)
// mistake: every run of something runs don't belong to
onEach(RunApproved, run.about.operations.stop)
// mistake: a thing listed under the wrong name
app({ name: "x", things: { job: run } })

// mistake: code for a gap left out
start(factory, { store: db, work: { task: { spend: () => ({ spent: 1 }) } } })
// mistake: code that sets a field the plan didn't give it
const extra: Work<typeof spend> = () => ({ spent: 1, budget: 0 })
// mistake: code that sets the state by hand
const state: Work<typeof spend> = () => ({ spent: 1, state: "done" })
// mistake: code that goes to the network in the middle of a save
const waits: Work<typeof spend> = async () => ({ spent: 1 })
// mistake: an outside call that can't say what happened to a lost answer
const blind: Work<typeof launch> = { send: async () => ({ ending: "noAnswer" }) }
// mistake: an outside call with an ending of its own
const invented: Work<typeof launch> = { send: async () => ({ ending: "maybe" }), look: async () => ({ ending: "noAnswer" }) }

const approved = await bo.run.approve("r1")
// mistake: using the result without checking it worked
approved.state
// mistake: handling an error that can't happen
if (!approved.ok && approved.error.tag === "NoFiles") throw approved
const always = { NotAllowed: () => 0, NotFound: () => 0, WrongState: () => 0, RequestReused: () => 0, Broken: () => 0 }
// mistake: forgetting an error
match(approved, { ok: () => 1, ...always })
// mistake: keeping a handler for an error that can't happen any more
match(approved, { ok: () => 1, ...always, WroteIt: () => 0, NoFiles: () => 0 })
const opened = await live.as({ id: "ada", roles: ["manager"] }).run.open({ task: "t1", worker: "pi", cost: 1 })
// mistake: forgetting an error that comes from another thing
match(opened, { ok: () => 1, ...always, BadInput: () => 0 })
// mistake: leaving out input
bo.run.submit("r1")
// mistake: putting the options where the input goes
bo.run.approve("r1", { request: "mine" })
// mistake: asking for something only the app itself may do
bo.run.begin("r1", { sandbox: "x" })
// mistake: asking for something that isn't in the plan
bo.run.deploy("r1")

const { invoice } = connect<typeof billing>({ url: "http://billing.invalid" })
const shown = await invoice.show("i1")
// mistake: null in place of the required list
invoice.draft({ notes: null })
// mistake: leaving out the required list
invoice.draft({})
// mistake: a number where only text or null is allowed
invoice.draft({ notes: [1] })
// mistake: an empty item must be null
invoice.draft({ notes: [undefined] })
// mistake: a null in a list of required tags
invoice.draft({ notes: [], lines: [{ tags: [null], notes: [] }] })
// mistake: reading an empty note as text
if (shown.ok) shown.notes.map(note => note.toUpperCase())
// mistake: changing the returned list
if (shown.ok) shown.notes.push("last")
// mistake: reading an empty line as a group
if (shown.ok) shown.lines?.map(line => line.tags)
// mistake: promising only strings when a note may be empty
list<string>(optional(text))
const Order = record("order", { notes: list<string>(text), lines: list(group({ tags: list(text) })) })
// mistake: an event carrying stored lines without their notes field
on(event("Ordered", Order, ["notes", "lines"]), billing.things.invoice.draft)

const others = { task: { spend: () => ({ spent: 1 }) } }
const total = async () => ({ cents: 0, tries: 0 })
const lost = async () => ({ ending: "noAnswer" }) as const
// mistake: an outside call on Convex that can't look up a lost answer
serve(factory, { at: "x", who: () => null, work: { ...others, run: { cost: total, launch: (ctx) => ({ send: lost, by: ctx.auth }) } } })
// mistake: waiting for Convex's ctx in an app that isn't on Convex
start(factory, { store: db, work: { ...others, run: { cost: total, launch: () => ({ send: lost, look: lost }) } } })

// These are right, and must compile.
serve(factory, { at: "x", who: () => null, work: { ...others, run: { cost: total, launch: (ctx) => ({ send: async ({ key }) => ((await ctx.storage.getUrl(key)) ? lost() : lost()), look: lost }) } } })
serve(factory, { at: "x", who: () => null, work: { ...others, run: { cost: total, launch: { send: lost, look: lost } } } })
invoice.draft({ notes: ["first", null] })
invoice.draft({ notes: [], lines: null })
invoice.draft({ notes: [], lines: [null, { tags: ["new"], notes: [null] }] })
if (shown.ok) {
  const notes: readonly (string | null)[] = shown.notes
  notes.map(note => note?.toUpperCase())
  for (const line of shown.lines ?? []) {
    if (line && line.notes !== null) line.notes.map(note => note?.toUpperCase())
  }
}
match(approved, { ok: (run) => run.state, ...always, WroteIt: ({ worker }) => worker })
match(opened, { ok: (run) => run.id, ...always, BadInput: () => 0, BudgetSpent: ({ budget, spent }) => budget - spent })
const Person = record("member", { email: unique(text), joined: time, by: person, nick: optional(text) })
const Joined = event("Joined", Person)
export const join = create(Person, { does: "x", who: role("anyone"), input: { email: text }, sets: { email: "input", joined: "now", by: "actor" }, emits: Joined })
export const kick = operation(Person, { does: "x", who: [manager, system], refuse: [error("Boss").when(({ member }: Asking<typeof Person>) => member.nick === "boss" && {})], emits: Joined })
const claimOnce = operation(Person, { does: "x", who: manager, replay: "refuse", emits: Joined })
const claimed = await start(app({ name: "once", things: { member: thing(Person, { states: machine({ new: { join: "in" }, in: { claimOnce: "done" }, done: {} }), operations: { join, claimOnce } }) } }), { store: db }).as({ id: "ada", roles: ["manager"] }).member.claimOnce("m1")
// mistake: forgetting RequestRepeated on a replay:"refuse" operation
match(claimed, { ok: ({ repeat }) => repeat, ...always })
const onceRepeat: boolean | number = match(claimed, { ok: ({ repeat }) => repeat, RequestRepeated: ({ id }) => id === "", ...always })
export const used = [extra, state, waits, blind, invented, worker, Task, onceRepeat]
