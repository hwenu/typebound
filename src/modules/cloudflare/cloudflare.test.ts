import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { minutes, seconds, noAnswer, worked } from "typebound"
import { durable, type Storage } from "typebound/cloudflare"
import { factory } from "../../../examples/workflow/app.ts"
import { good } from "../../../test/support/world.ts"

/** A pretend Durable Object. test/cloudflare.mjs uses the real runtime. */
function object() {
  const database = new DatabaseSync(":memory:")
  const kept: { alarm: number | null } = { alarm: null }
  const storage: Storage = {
    sql: { exec: (statement, ...values) => ({ toArray: () => database.prepare(statement).all(...values) }) },
    async transaction(work) {
      const before = kept.alarm
      database.exec("begin")
      try {
        const result = await work()
        database.exec("commit")
        return result
      } catch (error) {
        database.exec("rollback")
        kept.alarm = before
        throw error
      }
    },
    getAlarm: async () => kept.alarm,
    setAlarm: async (at) => void (kept.alarm = at),
    deleteAlarm: async () => void (kept.alarm = null),
  }
  return { storage, kept }
}

function world() {
  const { storage, kept } = object()
  const time = { now: 1_000_000 }
  const live = durable(factory, storage, {
    clock: () => time.now,
    work: {
      task: { spend: ({ task, input }) => ({ spent: task.spent + input.cost }) },
      run: {
        cost: async () => ({ cents: 0, tries: 0 }),
        launch: {
          send: async ({ sends }) => (sends.worker === "quiet" ? noAnswer() : worked({ sandbox: "box" })),
          look: async () => worked({ sandbox: "found" }),
        },
      },
    },
  })
  return { live, kept, time, ada: live.as({ id: "ada", roles: ["manager"] }) }
}

test("the alarm is set for whatever is due next, and only when something is", async () => {
  const { live, kept, time, ada } = world()
  const { id: task } = good(await ada.task.plan({ title: "Add search", budget: 500 }))
  assert.equal(kept.alarm, null)

  good(await ada.run.open({ task, worker: "pi", cost: 1 }))
  assert.equal(kept.alarm, time.now)
  await live.alarm()
  assert.equal(kept.alarm, time.now + 2 * minutes(60), "the deadline for the work comes next")

  good(await ada.run.open({ task, worker: "quiet", cost: 1 }))
  assert.equal(kept.alarm, time.now, "something sooner moves the alarm forward")
  await live.alarm()
  assert.equal(kept.alarm, time.now + seconds(5), "then it looks up the lost answer")
})

test("a refusal leaves the alarm alone, and an alarm with nothing left to do goes away", async () => {
  const { live, kept, time, ada } = world()
  const { id: task } = good(await ada.task.plan({ title: "Add search", budget: 5 }))
  assert.equal((await ada.run.open({ task, worker: "pi", cost: 900 })).ok, false)
  assert.equal(kept.alarm, null)

  good(await ada.run.open({ task, worker: "pi", cost: 1 }))
  await live.alarm()
  good(await ada.task.cancel(task))
  time.now += 2 * minutes(60)
  await live.alarm()
  assert.equal(kept.alarm, null)
})
