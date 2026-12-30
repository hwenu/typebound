import assert from "node:assert/strict"
import { cpSync, mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { convexTest } from "convex-test"

// The proof app needs the factory beside it. Inside the repository, so the copy can still import typebound.
const folder = mkdtempSync(join(import.meta.dirname, "copy-"))
after(() => rmSync(folder, { recursive: true, force: true }))
cpSync("test/proof", folder, { recursive: true })
cpSync("examples/factory", join(folder, "factory"), { recursive: true })

// The pretend Convex keeps scheduled work in timers. Don't wait ten minutes for the ones that no longer matter.
const later = globalThis.setTimeout
globalThis.setTimeout = Object.assign((work: () => void, ms = 0) => (ms > 30_000 ? later(work, ms).unref() : later(work, ms)), later) as typeof later

const load = (path: string) => import(join(folder, path))
const modules = Object.fromEntries(
  ["factory", "http", "schema"].map((name) => [`./convex/${name}.ts`, () => load(`convex/${name}.ts`)] as const),
)

async function backend() {
  const { default: schema } = await load("convex/schema.ts")
  const t = convexTest(schema, { ...modules, "./convex/_generated/api.js": async () => ({}) })
  const send = (url: string, init?: RequestInit) => t.fetch(new URL(url).pathname, init)
  return { t, outside: { url: "http://convex.test", fetch: send, sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)) } }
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
