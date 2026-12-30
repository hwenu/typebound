import assert from "node:assert/strict"
import { test } from "node:test"
import { app, hours, integer, logged, minutes, noAnswer, outside, seconds, start, thing, worked } from "typebound"
import { memory } from "typebound/memory"
import { audit, collect, metrics } from "typebound/signals"
import { TaskPlanned } from "../examples/factory/task/events.ts"
import { Task } from "../examples/factory/task/record.ts"
import { task } from "../examples/factory/task/task.ts"
import { spend } from "../examples/factory/task/work/spend.ts"
import { good, people, refusal, world } from "./support/world.ts"

type World = ReturnType<typeof world>

async function opened(w: World) {
  const task = good(await w.ada.task.plan({ title: "Add search", budget: 500 })).id
  const run = good(await w.ada.run.open({ task, worker: "pi", cost: 200 })).id
  return { task, run }
}

async function stateOf(w: World, id: string) {
  return (await w.live.history({ thing: "run", id })).at(-1)?.to
}

async function agrees(w: World) {
  assert.deepEqual(await audit({ live: w.live, signals: w.signals, metrics: w.numbers }), [])
}

test("a call that works makes the move the plan gives it", async () => {
  const w = world()
  const { run } = await opened(w)
  assert.equal(await stateOf(w, run), "starting")
  assert.equal(await w.live.tick(), 1)
  assert.equal(await stateOf(w, run), "working")
  const event = w.signals.events.at(-1)
  assert.deepEqual(
    [event?.name, event?.outcome, event?.then, event?.logged],
    ["run.launch", "worked", ["run.begin"], { sandbox: "box-1" }],
  )
  assert.equal(event?.trace, w.signals.events.find((one) => one.name === "run.open")?.trace)
  await agrees(w)
})

test("a call that is refused says why", async () => {
  const w = world()
  w.boxes.next.push("full")
  const { run } = await opened(w)
  await w.live.tick()
  assert.equal(await stateOf(w, run), "failed")
  assert.equal(w.db.rows("run")[0]?.["why"], "No sandbox is free")
  assert.equal(w.signals.events.at(-1)?.group, "outside")
  await agrees(w)
})

test("a lost answer is looked up, and never sent twice", async () => {
  const w = world()
  w.boxes.next.push("drop")
  const { run } = await opened(w)
  await w.live.tick()
  assert.equal(await stateOf(w, run), "starting")
  assert.equal(w.signals.events.at(-1)?.outcome, "unsure")
  w.wait(seconds(5))
  await w.live.tick()
  assert.equal(await stateOf(w, run), "working")
  assert.deepEqual(
    w.boxes.calls.map((call) => call.split(" ")[0]),
    ["start", "find"],
  )
  await agrees(w)
})

test("an answer that never comes ends as no answer, after looking five times", async () => {
  const w = world()
  w.boxes.next.push("dead")
  const { run } = await opened(w)
  for (let hour = 0; hour < 4; hour += 1) {
    for (let minute = 0; minute < 60; minute += 1) {
      await w.live.tick()
      w.wait(minutes(1))
    }
  }
  assert.equal(await stateOf(w, run), "lost")
  assert.deepEqual(
    w.boxes.calls.map((call) => call.split(" ")[0]),
    ["start", "find", "find", "find", "find", "find"],
  )
  await agrees(w)
})

test("a worker that goes quiet after sending doesn't cause a second send", async () => {
  let wake = () => {}
  const asleep = new Promise<void>((resolve) => (wake = resolve))
  const calls: string[] = []
  const launch = {
    async send() {
      calls.push("send")
      await asleep
      return worked({ sandbox: "box-9" })
    },
    async look() {
      calls.push("look")
      return worked({ sandbox: "box-9" })
    },
  }
  const w = world({ launch })
  const { run } = await opened(w)
  const slow = w.live.tick()
  await new Promise((resolve) => setTimeout(resolve, 10))
  w.wait(minutes(10) + seconds(6))
  await w.live.tick()
  assert.equal(await stateOf(w, run), "working")
  wake()
  await slow
  assert.equal(await stateOf(w, run), "working")
  assert.deepEqual(calls, ["send", "look"])
  await agrees(w)
})

test("a worker returning after a successful lookup doesn't charge the task twice", async () => {
  const quote = outside(Task, {
    does: "Find the cost of a task.",
    after: TaskPlanned,
    gives: { cost: logged(integer) },
    within: minutes(1),
    ifUnsure: "look",
    worked: task.spend,
    refused: task.finish,
    noAnswer: task.finish,
  })
  const billing = app({
    name: "billing",
    things: { task: thing(Task, { ...task.about, outside: { quote } }) },
  })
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

test("a worker returning with no answer can't shorten the next worker's wait", async () => {
  let looks = 0
  const w = world({
    launch: {
      async send() {
        w.wait(minutes(11))
        await w.live.tick()
        return noAnswer()
      },
      look: async () => (++looks === 1 ? noAnswer() : worked({ sandbox: "box-1" })),
    },
  })
  const { run } = await opened(w)
  await w.live.tick()
  w.wait(seconds(5))
  assert.equal(await w.live.tick(), 0)
  w.wait(seconds(25))
  assert.equal(await w.live.tick(), 1)
  assert.equal(await stateOf(w, run), "working")
  await agrees(w)
})

test("a call for something that already moved on is never made", async () => {
  const w = world()
  const { task, run } = await opened(w)
  good(await w.ada.task.cancel(task))
  await w.live.tick()
  assert.equal(await stateOf(w, run), "stopped")
  assert.deepEqual(w.boxes.calls, [])
  await agrees(w)
})

test("an answer that comes too late moves nothing, but is still written down", async () => {
  const w = world()
  const { task, run } = await opened(w)
  const start = w.boxes.start
  w.boxes.start = async (key) => {
    good(await w.ada.task.cancel(task))
    return start(key)
  }
  await w.live.tick()
  const last = (await w.live.history({ thing: "run", id: run })).at(-1)
  assert.deepEqual(
    [last?.operation, last?.event, last?.to, last?.changed],
    ["run.launch", "worked", "stopped", { sandbox: "box-1" }],
  )
  const event = w.signals.events.at(-1)
  assert.deepEqual([event?.outcome, event?.group, event?.because], ["worked", "outside", "run.begin: WrongState"])
  await agrees(w)
})

test("an answer the plan doesn't describe counts as no answer, and is reported as a bug", async () => {
  const w = world({ launch: { send: async () => worked({ sandbox: 7 }) as never, look: async () => noAnswer() } })
  const { run } = await opened(w)
  await w.live.tick()
  assert.equal(await stateOf(w, run), "starting")
  assert.equal(w.broken.length, 1)
})

test("a worker that takes too long loses the run, but not one that finished", async () => {
  const w = world()
  const { run } = await opened(w)
  await w.live.tick()
  w.wait(hours(1))
  good(await w.pi.run.submit(run, { files: ["a"] }))
  w.wait(hours(1))
  await w.live.tick()
  assert.equal(await stateOf(w, run), "checking")
  good(await w.bo.run.reject(run))
  w.wait(hours(2) - 1)
  await w.live.tick()
  assert.equal(await stateOf(w, run), "working")
  w.wait(1)
  await w.live.tick()
  assert.equal(await stateOf(w, run), "failed")
  assert.deepEqual(refusal(await w.pi.run.submit(run, { files: ["a"] })), {
    tag: "WrongState",
    state: "failed",
    allows: [],
  })
  await agrees(w)
})

test("keepGoing does what is due, and stops when it is told", async () => {
  const w = world()
  const stop = w.live.keepGoing(5)
  const { run } = await opened(w)
  while ((await stateOf(w, run)) !== "working") await new Promise((resolve) => setTimeout(resolve, 5))
  await stop()
})
