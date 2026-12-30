import assert from "node:assert/strict"
import { cpSync, mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { makeFunctionReference } from "convex/server"
import { ConvexError } from "convex/values"
import { convexTest } from "convex-test"
import { noAnswer } from "typebound"
import { serve } from "typebound/convex"
import { factory } from "../../../examples/workflow/app.ts"

// The proof app needs the factory beside it. Inside the repository, so the copy can still import typebound.
const folder = mkdtempSync(join(import.meta.dirname, "../../../test/copy-"))
after(() => rmSync(folder, { recursive: true, force: true }))
cpSync("test/proof", folder, { recursive: true })
cpSync("examples/workflow", join(folder, "factory"), { recursive: true })

// The pretend Convex keeps scheduled work in timers. Don't wait ten minutes for the ones that no longer matter.
const later = globalThis.setTimeout
globalThis.setTimeout = Object.assign(
  (work: () => void, ms = 0) => (ms > 30_000 ? later(work, ms).unref() : later(work, ms)),
  later,
) as typeof later

const load = (path: string) => import(join(folder, path))
const modules = Object.fromEntries(
  ["factory", "http", "sandboxes", "schema"].map(
    (name) => [`./convex/${name}.ts`, () => load(`convex/${name}.ts`)] as const,
  ),
)

async function backend() {
  const { default: schema } = await load("convex/schema.ts")
  const t = convexTest(schema, { ...modules, "./convex/_generated/api.js": async () => ({}) })
  const send = (url: string, init?: RequestInit) => t.fetch(new URL(url).pathname, init)
  return {
    t,
    outside: {
      url: "http://convex.test",
      fetch: send,
      sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    },
  }
}

test("the factory runs on Convex: saving, refusing, launching, looking up, deadlines and agents", async () => {
  const { exercise } = await load("suite.ts")
  const { outside } = await backend()
  const log = console.log
  const printed: string[] = []
  console.log = (line: string) => printed.push(line)
  const passed: string[] = await exercise(outside).finally(() => (console.log = log))
  assert.equal(passed.length, 14)
  assert.ok(printed.some((line) => JSON.parse(line).outcome === "BudgetSpent"))
})

test("a signed-in person can ask and look, and look never saves", async () => {
  const { t } = await backend()
  const ada = t.withIdentity({ subject: "ada" })
  const ask = makeFunctionReference<"mutation">("factory:ask")
  const look = makeFunctionReference<"query">("factory:look")
  const log = console.log
  console.log = () => {}
  after(() => (console.log = log))

  const stranger = { ok: false, error: { tag: "NotSignedIn" } }
  assert.deepEqual(await t.mutation(ask, { name: "task.plan", input: { title: "x", budget: 1 } }), stranger)
  assert.deepEqual(await t.query(look, { name: "run.queue" }), stranger)

  const { id } = await ada.mutation(ask, { name: "task.plan", input: { title: "Add search", budget: 500 } })
  assert.deepEqual(await ada.query(look, { name: "task.show", id }), {
    ok: true,
    id,
    state: "open",
    title: "Add search",
    budget: 500,
    spent: 0,
  })
  assert.equal((await ada.query(look, { name: "task.cancel", id })).state, "cancelled")
  assert.equal((await ada.query(look, { name: "task.show", id })).state, "open")
})

test("a save that breaks half way is undone by Convex, and the caller hears Broken", async () => {
  const broken: string[] = []
  const settings = {
    at: "factory",
    work: {
      task: { spend: () => ({ spent: 0 }) },
      run: {
        cost: async () => ({ cents: 0, tries: 0 }),
        launch: { send: async () => noAnswer(), look: async () => noAnswer() },
      },
    },
    who: () => ({ id: "ada", roles: ["manager"] }),
    onBroken: (error: unknown) => broken.push(String(error)),
  }
  const { functions, live } = serve(factory, settings)
  let writes = 0
  const query = () => ({ withIndex: () => ({ unique: async () => null }) })
  const insert = async () => {
    writes += 1
    if (writes === 2) throw new Error("the disk is full")
  }
  const context = { db: { query, insert }, scheduler: { runAt: async () => null } }
  const plan = { name: "task.plan", input: { title: "x", budget: 1 } }
  const thrown: unknown = await Reflect.get(functions.ask, "_handler")(context, plan).catch(
    (error: unknown) => error,
  )
  assert.ok(thrown instanceof ConvexError, "it has to throw, or Convex would keep the first half")
  assert.equal(thrown.data.error.tag, "Broken")
  assert.deepEqual(broken, ["Error: the disk is full"])

  const runMutation = () => Promise.reject(thrown)
  const answer = await live({ runMutation }).ask({ ...plan, actor: { id: "ada", roles: ["manager"] } })
  assert.deepEqual(answer, thrown.data)
})

test("an outside call that breaks while reaching for Convex counts as no answer", async () => {
  const broken: string[] = []
  const { functions } = serve(factory, {
    at: "factory",
    who: () => null,
    onBroken: (error) => broken.push(String(error)),
    work: {
      task: { spend: () => ({ spent: 0 }) },
      run: {
        cost: async () => ({ cents: 0, tries: 0 }),
        launch: () => {
          throw new Error("no such component")
        },
      },
    },
  })
  const saved: unknown[] = []
  const runMutation = async (_: unknown, { made }: { made: { ending: unknown } }) => saved.push(made.ending)
  const job = {
    id: "j1",
    name: "run.launch",
    how: "send",
    tries: 1,
    within: 1_000,
    sends: { id: "r1" },
    trace: "0",
  }
  await Reflect.get(functions.call, "_handler")({ runMutation }, { job })
  assert.deepEqual(saved, [{ ending: "noAnswer" }])
  assert.deepEqual(broken, ["Error: no such component"])
})
