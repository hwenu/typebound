import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { good } from "../../../test/support/world.ts"
import { demoBoard, demoRepository } from "./demo.ts"
import { openFactory } from "./factory.ts"
import { scripted } from "./script.ts"
import { openRepository } from "./work/repository.ts"
import { codeTools } from "./work/tools.ts"

const folders: string[] = []
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })))

async function world() {
  const dir = mkdtempSync(join(tmpdir(), "factory-"))
  folders.push(dir)
  const from = demoRepository(join(dir, "demo"))
  const heard: string[] = []
  const settings = { dir, from, branch: "main", checks: "node --test", brain: scripted }
  const open = (checks = settings.checks) =>
    openFactory({ ...settings, checks, tell: (text) => void heard.push(text) })
  const git = (...args: string[]) => execFileSync("git", args, { cwd: from, encoding: "utf8" }).trim()
  return { dir, from, heard, open, git }
}
type Open = Awaited<ReturnType<Awaited<ReturnType<typeof world>>["open"]>>

const you = ({ live }: Open) => live.as({ id: "you", roles: ["owner"] })
const states = async ({ live }: Open, id: string) =>
  (await live.history({ thing: "change", id })).filter(({ from, to }) => from !== to).map(({ to }) => to)

/** Everything up to where the owner's yes is needed. */
async function ready(factory: Open, settings: Partial<typeof demoBoard> = {}) {
  const board = good(await you(factory).board.open({ ...demoBoard, ...settings })).id
  await factory.live.tick()
  const [change] = good(await you(factory).change.list({ board })).found
  assert.ok(change)
  return { board, change }
}

test("a bug becomes a checked, reviewed and approved commit on main", async () => {
  const w = await world()
  const factory = await w.open()
  const { change } = await ready(factory)
  assert.equal(change.state, "yours")
  assert.equal(w.git("log", "--format=%s", "main"), "Split bills")

  good(await you(factory).change.approve(change.id))
  await factory.live.tick()
  assert.equal(w.git("rev-parse", "main"), change.commit)
  assert.match(w.git("show", "main:split.js"), /one each/)
  assert.deepEqual(await states(factory, change.id), [
    "todo",
    "building",
    "blocked", // The builder found the plan was wrong. The manager heard, and wrote a better one.
    "todo",
    "building",
    "checking",
    "review",
    "reviewing",
    "yours",
    "merging",
    "merged",
  ])
  assert.match(change.why ?? "", /The plan can't work/)
  assert.deepEqual(
    w.heard.map((text) => text.match(/is (stuck|ready|on main)/)?.[1]),
    ["stuck", "ready", "on main"],
  )
  await factory.close()
})

test("it carries on when it is opened again, and nothing happens twice", async () => {
  const w = await world()
  const first = await w.open()
  const board = good(await you(first).board.open(demoBoard)).id
  await first.close()

  const second = await w.open()
  await second.live.tick()
  const [change] = good(await you(second).change.list({ board })).found
  assert.ok(change)
  await second.close()

  const third = await w.open()
  good(await you(third).change.approve(change.id))
  await third.live.tick()
  assert.equal(good(await you(third).change.show(change.id)).state, "merged")
  assert.equal(good(await you(third).change.list({ board })).found.length, 1)
  await third.close()
})

test("nobody can skip the checks, and only the owner lets a change onto main", async () => {
  const w = await world()
  const factory = await w.open()
  const { change } = await ready(factory)
  const everybody = { id: change.builder ?? "", roles: ["manager", "builder", "reviewer", "host"] }
  const no = await factory.live.as(everybody).change.approve(change.id)
  assert.equal(!no.ok && no.error.tag, "NotAllowed")

  const all = { id: "you", roles: ["owner", "manager", "builder", "reviewer", "host", "system"] }
  const skip = await factory.live.ask({ name: "change.passed", actor: all, id: change.id })
  assert.equal(!skip.ok && skip.error.tag, "NotAllowed")
  await factory.close()
})

test("a commit that was checked against an older main doesn't land", async () => {
  const w = await world()
  const factory = await w.open()
  const { change } = await ready(factory)
  const tree = w.git("rev-parse", "main^{tree}")
  const who = ["-c", "user.name=ada", "-c", "user.email=ada@localhost"]
  const newer = w.git(...who, "commit-tree", tree, "-p", "main", "-m", "Somebody else's work")
  w.git("update-ref", "refs/heads/main", newer)

  good(await you(factory).change.approve(change.id))
  await factory.live.tick()
  assert.ok((await states(factory, change.id)).includes("blocked"))
  assert.equal(w.git("rev-parse", "main"), newer)
  await factory.close()
})

test("work that fails the checks goes to the manager, never to a reviewer", async () => {
  const w = await world()
  const factory = await w.open("echo it is broken && exit 1")
  const { change } = await ready(factory, { limit: 2 })
  const went = await states(factory, change.id)
  assert.deepEqual(went.slice(-3), ["checking", "blocked", "todo"])
  assert.ok(!went.includes("review"))
  assert.match(change.why ?? "", /it is broken/)
  await factory.close()
})

test("a board can't start more agents than its limit", async () => {
  const w = await world()
  const factory = await w.open()
  const { board, change } = await ready(factory, { limit: 1 })
  assert.equal(change.state, "todo")
  assert.equal(good(await you(factory).board.show(board)).started, 1)
  const manager = factory.live.as({ id: demoBoard.manager, roles: ["manager"] })
  const no = await manager.change.assign(change.id, { builder: change.builder ?? "", note: "Again" })
  assert.deepEqual(!no.ok && no.error, { tag: "LimitReached", limit: 1, in: "board.count" })
  await factory.close()
})

test("you only hear what the board's settings ask for", async () => {
  const w = await world()
  const factory = await w.open()
  await ready(factory, { tellMe: ["approval"] })
  assert.equal(w.heard.length, 1)
  assert.match(w.heard[0] ?? "", /ready/)
  const missed = good(await you(factory).alert.all()).found.filter(({ state }) => state === "untold")
  assert.deepEqual(
    missed.map(({ about }) => about),
    ["stuck"],
  )
  await factory.close()
})

test("closing a board stops its changes", async () => {
  const w = await world()
  const factory = await w.open()
  const { board, change } = await ready(factory)
  good(await you(factory).board.close(board))
  assert.equal(good(await you(factory).change.show(change.id)).state, "cancelled")
  await factory.close()
})

test("an agent only reaches files in its own folder", async () => {
  const w = await world()
  const repository = await openRepository(w.from, "main", w.dir)
  const path = await repository.toBuild("change", "first")
  symlinkSync(w.dir, join(path, "way-out"))
  const read = codeTools(repository, path, "true", ["read"]).find(({ name }) => name === "read_file")
  const reading = async (file: string) => Reflect.apply(read?.execute ?? assert.fail, read, [{ path: file }])
  await assert.doesNotReject(reading("split.js"))
  for (const file of ["../../factory.db", "/etc/passwd", "way-out/factory.db", ".git"])
    await assert.rejects(reading(file), /isn't in your folder/)
})
