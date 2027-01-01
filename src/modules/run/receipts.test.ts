import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { defineSchema } from "convex/server"
import { defineTestApp } from "convex-test"
import {
  app,
  create,
  event,
  fixed,
  integer,
  machine,
  operation,
  person,
  read,
  record,
  role,
  start,
  text,
  thing,
} from "typebound"
import { connect } from "typebound/client"
import { serve, tables } from "typebound/convex"
import { memory } from "typebound/memory"
import { collect } from "typebound/signals"
import { sqlite } from "typebound/sqlite"
import { good, people } from "../../../test/support/world.ts"

const manager = role("manager")
const Task = record("task", { title: text, spent: integer, owner: person })
const plan = create(Task, {
  does: "Plan a task.",
  who: manager,
  input: { title: text },
  sets: { title: "input", spent: fixed(0), owner: "actor" },
  shows: ["spent"],
  emits: event("Planned", Task),
})
const spend = operation(Task, {
  does: "Record the cost so far.",
  who: manager,
  input: { spent: integer },
  sets: { spent: "input" },
  emits: event("Spent", Task),
})
const rename = operation(Task, {
  does: "Rename a task.",
  who: [manager.namedIn("owner"), role("admin")],
  input: { title: text },
  sets: { title: "input" },
  shows: ["title", "spent"],
  emits: event("Renamed", Task),
})
const handOver = operation(Task, {
  does: "Give a task to somebody else.",
  who: manager.namedIn("owner"),
  input: { owner: person },
  sets: { owner: "input" },
  shows: ["owner"],
  emits: event("HandedOver", Task),
})
const claim = operation(Task, {
  does: "Reserve a one-shot external action for a task.",
  who: manager,
  replay: "refuse",
  emits: event("Claimed", Task),
})
const states = machine({
  new: { plan: "open" },
  open: { spend: "open", rename: "open", handOver: "open", claim: "claimed" },
  claimed: {},
})
const show = read(Task, { does: "Look at the task.", who: manager, shows: ["title", "spent"] })
const tasks = app({
  name: "tasks",
  things: { task: thing(Task, { states, operations: { plan, spend, rename, handOver, claim }, reads: { show } }) },
})

async function check(ada: ReturnType<typeof connect<typeof tasks>>, restart = () => ada) {
  const input = { title: "Add search" }
  const first = good(await ada.task.plan(input, { request: "r1" }))
  assert.deepEqual(first, { ok: true, id: first.id, state: "open", spent: 0, repeat: false })
  const title = { title: "Improve search" }
  const renamed = good(await ada.task.rename(first.id, title, { request: "r2" }))
  assert.deepEqual(renamed, { ok: true, id: first.id, state: "open", ...title, spent: 0, repeat: false })
  good(await ada.task.spend(first.id, { spent: 100 }))
  good(await ada.task.rename(first.id, { title: "Replace search" }))
  const again = restart()
  assert.deepEqual(await again.task.plan(input, { request: "r1" }), { ...first, repeat: true })
  assert.deepEqual(await again.task.rename(first.id, title, { request: "r2" }), { ...renamed, repeat: true })
  const { repeat: _, ...shown } = renamed
  assert.deepEqual(await again.task.show(first.id), { ...shown, title: "Replace search", spent: 100 })
  const claimed = good(await again.task.claim(first.id, {}, { request: "c1" }))
  assert.deepEqual(claimed, { ok: true, id: first.id, state: "claimed", repeat: false })
  assert.deepEqual(await again.task.claim(first.id, {}, { request: "c1" }), {
    ok: false,
    error: { tag: "RequestRepeated", id: first.id },
  })
  return first.id
}

test("memory repeats the original values without changing the task again", async () => {
  const live = start(tasks, { store: memory(), clock: () => 1 })
  const id = await check(live.as(people.ada))
  assert.equal((await live.history({ thing: "task", id })).length, 5)
})

test("repeats use the right version even when many changes share a timestamp", async () => {
  const ada = start(tasks, { store: memory(), clock: () => 1 }).as(people.ada)
  const { id } = good(await ada.task.plan({ title: "Add search" }))
  good(await ada.task.spend(id, { spent: 25 }))
  for (let i = 0; i < 105; i++) good(await ada.task.rename(id, { title: `Draft ${i}` }))
  const ask = () => ada.task.rename(id, { title: "Ready" }, { request: "r1" })
  const first = good(await ask())
  assert.equal(first.spent, 25)
  good(await ada.task.spend(id, { spent: 100 }))
  assert.deepEqual(await ask(), { ...first, repeat: true })
})

test("a repeat still needs a role that may act on this task", async () => {
  const signals = collect()
  const live = start(tasks, { store: memory(), telemetry: [signals] })
  const { id } = good(await live.as(people.ada).task.plan({ title: "Add search" }))
  const rename = (roles: string[]) =>
    live.as({ id: "bo", roles }).task.rename(id, { title: "Private title" }, { request: "r1" })
  const first = good(await rename(["admin"]))
  assert.deepEqual(await rename(["admin"]), { ...first, repeat: true })
  assert.equal(signals.events.at(-1)?.repeat, true)
  assert.equal(JSON.stringify(signals).includes("Private title"), false)
  assert.deepEqual(await rename([]), { ok: false, error: { tag: "NotAllowed", needs: ["manager", "admin"] } })
  assert.deepEqual(await rename(["manager"]), { ok: false, error: { tag: "NotFound", thing: "task", id } })
})

test("handing something over and asking again still gets the first answer", async () => {
  const live = start(tasks, { store: memory() })
  const [ada, bo] = [live.as(people.ada), live.as({ id: "bo", roles: ["manager"] })]
  const { id } = good(await ada.task.plan({ title: "Add search" }))
  const ask = () => ada.task.handOver(id, { owner: "bo" }, { request: "r1" })
  const first = good(await ask())
  assert.deepEqual(await ask(), { ...first, repeat: true })
  good(await bo.task.handOver(id, { owner: "cy" }))
  assert.deepEqual(await ask(), { ...first, repeat: true })
  // Somebody new can't use it to look at a task that isn't theirs.
  assert.deepEqual(await ada.task.handOver(id, { owner: "ada" }), {
    ok: false,
    error: { tag: "NotFound", thing: "task", id },
  })
})

test("SQLite gives the first answer after a restart", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "typebound-"))
  const path = join(folder, "tasks.db")
  let store = sqlite(tasks, path)
  t.after(() => {
    store.close()
    rmSync(folder, { recursive: true, force: true })
  })
  await check(start(tasks, { store }).as(people.ada), () => {
    store.close()
    store = sqlite(tasks, path)
    return start(tasks, { store }).as(people.ada)
  })
})

test("Convex gives the first answer after the task changes", async () => {
  const { functions } = serve(tasks, { at: "tasks", who: () => people.ada })
  const { api, createTest } = defineTestApp({ schema: defineSchema(tables(tasks)) }).defineModules({
    tasks: functions,
  })
  const backend = createTest({ transactionLimits: true })
  await check(connect<typeof tasks>((asked) => backend.mutation(api.tasks.ask, asked)))
})
