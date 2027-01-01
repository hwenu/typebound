import assert from "node:assert/strict"
import { test } from "node:test"
import { minutes } from "typebound"
import { audit } from "typebound/signals"
import { busy, good, people, refusal, world } from "../../../test/support/world.ts"

test("a run goes from opened to approved, and closes its task in the same save", async () => {
  const w = world()
  const { task, run } = await busy(w)
  good(await w.pi.run.submit(run, { files: ["search.ts"] }))
  assert.deepEqual(good(await w.bo.run.approve(run)), { ok: true, id: run, state: "approved", repeat: false })
  assert.equal(good(await w.ada.task.show(task)).state, "done")
  const history = await w.live.history({ thing: "run", id: run })
  assert.deepEqual(
    history.map(({ operation, from, to, by, because }) => [operation, from, to, by, because]),
    [
      ["run.open", "new", "starting", "ada", null],
      ["run.begin", "starting", "working", "system", "run.launch"],
      ["run.submit", "working", "checking", "pi", null],
      ["run.approve", "checking", "approved", "bo", null],
    ],
  )
  const [closed] = (await w.live.history({ thing: "task", id: task })).slice(-1)
  assert.equal(closed?.because, "run.approve")
  assert.equal(closed?.trace, history.at(-1)?.trace)
})

test("a no from something it sets off stops all of it, and says where it came from", async () => {
  const w = world()
  const task = good(await w.ada.task.plan({ title: "Add search", budget: 100 })).id
  const answer = await w.ada.run.open({ task, worker: "pi", cost: 101 })
  assert.deepEqual(refusal(answer), { tag: "BudgetSpent", budget: 100, spent: 0, in: "task.spend" })
  assert.equal(w.db.rows("run").length, 0)
  assert.equal(w.db.rows("typeboundLater").length, 0)
  assert.equal(w.db.rows("typeboundHistory").length, 1)
})

test("the errors nobody has to declare", async () => {
  const w = world()
  const { run } = await busy(w)
  assert.deepEqual(refusal(await w.pi.run.submit("nope", { files: ["a"] })), {
    tag: "NotFound",
    thing: "run",
    id: "nope",
  })
  assert.deepEqual(refusal(await w.bo.run.approve(run)), {
    tag: "WrongState",
    state: "working",
    allows: ["submit", "pause", "giveUp", "stop"],
  })
  assert.deepEqual(refusal(await w.live.ask({ name: "run.approve", actor: people.pi, id: run })), {
    tag: "NotAllowed",
    needs: ["reviewer"],
  })
  const bad = await w.live.ask({
    name: "run.submit",
    actor: people.pi,
    id: run,
    input: { files: "a.ts", state: "approved" },
  })
  assert.deepEqual(refusal(bad), {
    tag: "BadInput",
    problems: [
      { field: "state", needs: "to be left out: it isn't in the plan" },
      { field: "files", needs: "a list, each text" },
    ],
  })
  assert.equal((await w.live.ask({ name: "run.fly", actor: people.pi })).ok, false)
  assert.equal(w.signals.events.at(-1)?.name, "unknown")
})

test("somebody else's run looks exactly like one that doesn't exist", async () => {
  const w = world()
  const { run } = await busy(w)
  assert.deepEqual(refusal(await w.mo.run.submit(run, { files: ["a"] })), {
    tag: "NotFound",
    thing: "run",
    id: run,
  })
  assert.equal(w.signals.events.at(-1)?.because, "not theirs")
})

test("nobody can do what only the app may do, by any name", async () => {
  const w = world()
  const { run } = await busy(w)
  for (const roles of [["manager", "worker", "reviewer"], ["system"]]) {
    const answer = await w.live.ask({ name: "run.stop", actor: { id: "eve", roles }, id: run })
    assert.deepEqual(refusal(answer), { tag: "NotAllowed", needs: ["system"] })
  }
})

test("a company never sees another one's things", async () => {
  const w = world()
  const acme = w.live.as({ ...people.ada, scope: "acme" })
  const rival = w.live.as({ ...people.ada, scope: "rival" })
  const { id } = good(await acme.task.plan({ title: "Secret", budget: 5 }))
  assert.equal(good(await acme.task.show(id)).title, "Secret")
  assert.deepEqual(refusal(await rival.task.show(id)), { tag: "NotFound", thing: "task", id })
  assert.deepEqual(refusal(await rival.task.cancel(id)), { tag: "NotFound", thing: "task", id })
  assert.deepEqual(refusal(await rival.run.open({ task: id, worker: "pi", cost: 1 })), {
    tag: "NotFound",
    thing: "task",
    id,
    in: "task.spend",
  })
  assert.deepEqual(good(await rival.run.cost({ task: id })), { ok: true, cents: 0, tries: 0 })
})

test("the same request twice happens once and gets the first answer", async () => {
  const w = world()
  const { run } = await busy(w)
  const first = await w.pi.run.submit(run, { files: ["a"] }, { request: "r1" })
  good(await w.bo.run.reject(run))
  assert.deepEqual(await w.pi.run.submit(run, { files: ["a"] }, { request: "r1" }), { ...first, repeat: true })
  assert.equal(good(await w.pi.run.mine()).found[0]?.state, "working")
  assert.deepEqual(refusal(await w.pi.run.submit(run, { files: ["b"] }, { request: "r1" })), {
    tag: "RequestReused",
  })
  const both = await Promise.all([1, 2].map(() => w.pi.run.submit(run, { files: ["c"] }, { request: "r2" })))
  assert.deepEqual(both.map((answer) => (answer.ok ? answer.repeat : null)).sort(), [false, true])
  assert.equal(
    (await w.live.history({ thing: "run", id: run })).filter((one) => one.operation === "run.submit").length,
    2,
  )
})

test("two people at once: one wins and the other is told why", async () => {
  const w = world()
  const { run } = await busy(w)
  good(await w.pi.run.submit(run, { files: ["a"] }))
  const answers = await Promise.all([w.bo.run.approve(run), w.bo.run.reject(run)])
  assert.deepEqual(
    answers.map(({ ok }) => ok),
    [true, false],
  )
})

test("could asks the same question without doing it", async () => {
  const w = world()
  const { run } = await busy(w)
  assert.equal((await w.bo.could.run.approve(run)).ok, false)
  good(await w.pi.run.submit(run, { files: ["a"] }))
  assert.equal((await w.bo.could.run.approve(run)).ok, true)
  assert.equal(good(await w.bo.run.queue()).found.length, 1)
  assert.equal(w.signals.events.filter((event) => event.could).length, 2)
})

test("cancelling a task stops every run that can still stop", async () => {
  const w = world()
  const { task, run } = await busy(w)
  const other = good(await w.ada.run.open({ task, worker: "mo", cost: 100 })).id
  good(await w.ada.task.cancel(task))
  for (const id of [run, other]) assert.equal((await w.live.history({ thing: "run", id })).at(-1)?.to, "stopped")
  assert.deepEqual(w.signals.events.at(-1)?.then, ["run.stop", "run.stop"])
})

test("a question pauses the run, and only its own worker can ask", async () => {
  const w = world()
  const { run } = await busy(w)
  assert.deepEqual(refusal(await w.mo.question.ask({ run, asks: "Me?" })), {
    tag: "NotFound",
    thing: "run",
    id: run,
    in: "run.pause",
  })
  assert.equal(w.db.rows("question").length, 0)
  const question = good(await w.pi.question.ask({ run, asks: "Which index?" })).id
  assert.equal(good(await w.pi.run.mine()).found[0]?.state, "waiting")
  good(await w.ada.question.reply(question, { answer: "The small one" }))
  assert.equal(good(await w.pi.run.mine()).found[0]?.state, "working")
})

test("code that breaks, or gives back the wrong thing, saves nothing and says only where to look", async () => {
  const breaks = [
    () => {
      throw new Error("card 4242 4242 4242 4242")
    },
    () => ({ spent: "lots" }),
    async () => ({ spent: 1 }),
  ]
  for (const spend of breaks) {
    const w = world({ spend: spend as never })
    const task = good(await w.ada.task.plan({ title: "Add search", budget: 500 })).id
    const error = refusal(await w.ada.run.open({ task, worker: "pi", cost: 200 }))
    const event = w.signals.events.at(-1)
    assert.deepEqual(error, { tag: "Broken", trace: event?.trace })
    assert.equal(event?.group, "bug")
    assert.equal(w.db.rows("run").length, 0)
    assert.equal(JSON.stringify([w.signals.events, w.signals.spans]).includes("4242"), false)
    assert.equal(w.broken.length, 1)
  }
})

test("every signal agrees with what was saved, whatever happened", async () => {
  const w = world()
  const { run } = await busy(w)
  await w.pi.run.submit(run, { files: [] })
  await w.pi.run.submit(run, { files: ["a"] }, { request: "r" })
  await w.pi.run.submit(run, { files: ["a"] }, { request: "r" })
  await w.bo.could.run.approve(run)
  await w.bo.run.approve(run)
  await w.bo.run.approve(run)
  w.wait(minutes(500))
  await w.live.tick()
  assert.deepEqual(await audit({ live: w.live, signals: w.signals, metrics: w.numbers }), [])
})
