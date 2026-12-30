import assert from "node:assert/strict"
import { test } from "node:test"
import {
  app,
  event,
  integer,
  logged,
  machine,
  minutes,
  noAnswer,
  operation,
  outside,
  seconds,
  start,
  text,
  thing,
  worked,
} from "typebound"
import { memory } from "typebound/memory"
import { audit, collect, metrics } from "typebound/signals"
import { manager, TaskPlanned, Task, task } from "../../../examples/workflow/app.ts"
import { spend } from "../../../examples/workflow/work.ts"
import { good, people } from "../../../test/support/world.ts"

// A quote can arrive during review. Cancelling and planning again needs a new quote.
const quote = outside(Task, {
  does: "Find the cost of a task.",
  after: TaskPlanned,
  sends: ["title"],
  gives: { cost: logged(integer) },
  within: minutes(1),
  ifUnsure: "look",
  worked: task.spend,
  refused: task.finish,
  noAnswer: task.finish,
})
const review = operation(Task, { does: "Review the task.", who: manager, emits: event("ReviewStarted", Task) })
const revise = operation(Task, { does: "Revise the task.", who: manager, emits: event("RevisionStarted", Task) })
const replan = operation(Task, {
  does: "Try a different task.",
  who: manager,
  input: { title: text },
  sets: { title: "input" },
  emits: TaskPlanned,
})
const billing = app({
  name: "billing",
  things: {
    task: thing(Task, {
      states: machine({
        ...task.about.states,
        open: { ...task.about.states.open, review: "reviewing" },
        reviewing: { revise: "open", cancel: "cancelled", spend: "reviewing", finish: "done" },
        cancelled: { replan: "open" },
      }),
      operations: { ...task.about.operations, review, revise, replan },
      reads: task.about.reads,
      outside: { quote },
    }),
  },
})

test("a worker returning after a successful lookup doesn't charge the task twice", async () => {
  const signals = collect()
  const numbers = metrics()
  let now = 0
  async function send() {
    // Let a second worker recover the call before the first gets its reply.
    now += minutes(2)
    await live.tick()
    return worked({ cost: 100 })
  }
  const live = start(billing, {
    store: memory(),
    clock: () => now,
    telemetry: [signals, numbers],
    work: { task: { spend, quote: { send, look: async () => worked({ cost: 100 }) } } },
  })
  const ada = live.as(people.ada)
  const { id } = good(await ada.task.plan({ title: "Add search", budget: 500 }))
  await live.tick()
  assert.equal(good(await ada.task.show(id)).spent, 100)
  assert.deepEqual(
    signals.events.filter((event) => event.kind === "outside").map(({ tries, repeat }) => [tries, repeat]),
    [
      [2, false],
      [1, true],
    ],
  )
  assert.deepEqual(numbers.read().totals, [{ name: "task.quote", field: "cost", total: 100 }])
  assert.deepEqual(await audit({ live, signals, metrics: numbers }), [])
})

async function planned() {
  const sent: { title: string; key: string }[] = []
  const lookedUp: string[] = []
  let now = 0
  const signals = collect()
  const live = start(billing, {
    store: memory(),
    clock: () => now,
    telemetry: [signals],
    work: {
      task: {
        spend,
        quote: {
          async send({ key, sends }) {
            sent.push({ title: sends.title, key })
            return sends.title === "first" ? noAnswer() : worked({ cost: 200 })
          },
          async look({ key }) {
            lookedUp.push(key)
            return worked({ cost: 100 })
          },
        },
      },
    },
  })
  const ada = live.as(people.ada)
  const { id } = good(await ada.task.plan({ title: "first", budget: 500 }))
  return { live, ada, id, sent, lookedUp, signals, wait: () => (now += seconds(6)) }
}

test("a lost answer for a cancelled task can't charge its replacement", async () => {
  const { live, ada, id, sent, lookedUp, signals, wait } = await planned()
  await live.tick()
  good(await ada.task.cancel(id))
  wait()
  good(await ada.task.replan(id, { title: "second" }))
  good(await ada.task.review(id))
  await live.tick()
  assert.equal(good(await ada.task.show(id)).spent, 200)
  assert.deepEqual(lookedUp, [sent[0]?.key])
  assert.notEqual(sent[0]?.key, sent[1]?.key)
  const entries = await live.history({ thing: "task", id })
  assert.deepEqual(
    entries.slice(-2).map(({ operation, changed }) => [operation, changed]),
    [
      ["task.quote", { cost: 100 }],
      ["task.spend", { spent: 200 }],
    ],
  )
  assert.deepEqual(await audit({ live, signals }), [])
})

test("a cancelled call that never started doesn't send for the replacement", async () => {
  const { live, ada, id, sent, wait } = await planned()
  good(await ada.task.cancel(id))
  wait()
  good(await ada.task.replan(id, { title: "second" }))
  await live.tick()
  assert.deepEqual(
    sent.map(({ title }) => title),
    ["second"],
  )
  assert.equal(good(await ada.task.show(id)).spent, 200)
})

test("a quote stays valid throughout a review and revision", async () => {
  const { live, ada, id, sent, lookedUp, wait } = await planned()
  good(await ada.task.review(id))
  await live.tick()
  good(await ada.task.revise(id))
  wait()
  await live.tick()
  assert.deepEqual(lookedUp, [sent[0]?.key])
  assert.equal(good(await ada.task.show(id)).spent, 100)
})

test("a call that may have gone out before it was cancelled isn't sent again, and isn't forgotten", async () => {
  const order = outside(Task, {
    does: "Order the parts.",
    after: TaskPlanned,
    gives: { cost: integer },
    within: minutes(1),
    ifUnsure: "send again",
    worked: task.spend,
    refused: task.finish,
    noAnswer: task.finish,
  })
  const { states, operations } = task.about
  const shop = app({ name: "shop", things: { task: thing(Task, { states, operations, outside: { order } }) } })
  let [now, sent] = [0, 0]
  const signals = collect()
  const live = start(shop, {
    store: memory(),
    clock: () => now,
    telemetry: [signals],
    work: { task: { spend, order: { send: async () => ((sent += 1), noAnswer()) } } },
  })
  const ada = live.as(people.ada)
  const { id } = good(await ada.task.plan({ title: "Add search", budget: 500 }))
  await live.tick()
  good(await ada.task.cancel(id))
  now += seconds(6)
  await live.tick()
  now += minutes(200)
  assert.equal(await live.tick(), 0)
  assert.equal(sent, 1)
  const last = (await live.history({ thing: "task", id })).at(-1)
  assert.deepEqual([last?.operation, last?.event, last?.to], ["task.order", "noAnswer", "cancelled"])
  assert.deepEqual(await audit({ live, signals }), [])
})
