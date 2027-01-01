import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import {
  app,
  boolean,
  create,
  event,
  group,
  integer,
  list,
  machine,
  number,
  optional,
  record,
  role,
  start,
  text,
  thing,
  unique,
} from "typebound"
import { memory } from "typebound/memory"
import { sqlite } from "typebound/sqlite"
import { factory } from "../../../examples/workflow/app.ts"
import { busy, good, refusal, world } from "../../../test/support/world.ts"

const folder = mkdtempSync(join(tmpdir(), "typebound-"))
after(() => rmSync(folder, { recursive: true, force: true }))

const anyone = role("anyone")
const Member = record("member", {
  email: unique(text),
  age: number,
  admin: boolean,
  tags: list(text),
  home: group({ city: text }),
  nick: optional(unique(text)),
  visits: integer,
})
const { email, ...others } = Member.fields
const Joined = event("Joined", Member)
const join_ = create(Member, {
  does: "Join.",
  who: anyone,
  input: { email, ...others },
  sets: {
    email: "input",
    age: "input",
    admin: "input",
    tags: "input",
    home: "input",
    nick: "input",
    visits: "input",
  },
  shows: ["email", "age", "admin", "tags", "home", "nick", "visits"],
  emits: Joined,
})
const club = app({
  name: "club",
  things: {
    member: thing(Member, { states: machine({ new: { join: "in" }, in: {} }), operations: { join: join_ } }),
  },
})
const sam = {
  email: "sam@x",
  age: 1.5,
  admin: true,
  tags: ["a", "b"],
  home: { city: "Leeds" },
  nick: null,
  visits: 3,
}

const stores = { memory: () => memory(), sqlite: () => sqlite(club, ":memory:") }
for (const [name, open] of Object.entries(stores)) {
  test(`${name} gives back exactly what was saved, of every kind`, async () => {
    const me = start(club, { store: open() }).as({ id: "me", roles: ["anyone"] })
    const { ok, id, state, repeat, ...kept } = good(await me.member.join(sam))
    assert.deepEqual([ok, state, repeat, kept], [true, "in", false, sam])
    assert.ok(id)
  })

  test(`${name} keeps a unique field unique, but only within one company`, async () => {
    const live = start(club, { store: open() })
    const me = live.as({ id: "me", roles: ["anyone"] })
    good(await me.member.join(sam))
    assert.deepEqual(refusal(await me.member.join(sam)), { tag: "Taken", field: "email" })
    good(await me.member.join({ ...sam, email: "kim@x" }))
    good(await live.as({ id: "me", roles: ["anyone"], scope: "other" }).member.join(sam))
  })

  test(`${name} saves nothing when the work throws`, async () => {
    const store = open()
    const saving = store.transaction(async (tx) => {
      await tx.put("typeboundHistory", { id: "1", scope: "" })
      throw new Error("stop")
    })
    await assert.rejects(saving, /stop/)
    assert.equal(await store.transaction((tx) => tx.get("typeboundHistory", "1")), null)
  })
}

test("the whole factory runs on SQLite, and is still there after a restart", async () => {
  const path = join(folder, "factory.db")
  const first = sqlite(factory, path)
  const w = world({ store: first })
  const { task, run } = await busy(w)
  good(await w.pi.run.submit(run, { files: ["a.ts", "b.ts"] }))
  first.close()

  const again = world({ store: sqlite(factory, path) })
  assert.deepEqual(good(await again.bo.run.queue()).found, [
    { id: run, state: "checking", task, worker: "pi", files: ["a.ts", "b.ts"] },
  ])
  good(await again.bo.run.approve(run))
  assert.equal(good(await again.ada.task.show(task)).state, "done")
  assert.equal((await again.live.history({ thing: "run", id: run })).length, 4)
})

test("two processes on one SQLite file can't both win", async () => {
  const path = join(folder, "two.db")
  const one = world({ store: sqlite(factory, path) })
  const two = world({ store: sqlite(factory, path) })
  const { run } = await busy(one)
  good(await one.pi.run.submit(run, { files: ["a"] }))
  const answers = [await one.bo.run.approve(run), await two.bo.run.reject(run)]
  assert.deepEqual(
    answers.map(({ ok }) => ok),
    [true, false],
  )
})

test("SQLite adds a new field to an old file, and refuses to start on rows the plan no longer allows", () => {
  const path = join(folder, "old.db")
  const planned = (fields: object, states: object) =>
    ({
      name: "club",
      when: [],
      undecided: [],
      things: { member: { about: { ...club.things.member.about, record: { name: "member", fields }, states } } },
    }) as never
  const old = sqlite(planned({ email: text }, { new: {}, in: {} }), path)
  old.database.exec(`insert into member (id, scope, state, email) values ('1', '', 'in', 'a@x')`)
  old.close()
  sqlite(planned({ email: text, nick: optional(text) }, { new: {}, in: {} }), path).close()
  assert.throws(() => sqlite(planned({ email: text, age: integer }, { new: {}, joined: {} }), path), {
    name: "OldRows",
    message:
      "The saved member rows don't fit the plan: 1 saved as in, which isn't a state any more; 1 saved without age, which can't be empty.",
  })
})
