import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { after, test } from "node:test"
import {
  app,
  create,
  event,
  fixed,
  hours,
  id,
  machine,
  minutes,
  on,
  onEach,
  operation,
  outside,
  record,
  role,
  start,
  system,
  text,
  thing,
  error,
} from "typebound"
import { memory } from "typebound/memory"
import { brief, checklist, gaps, problems, readback, untested } from "typebound/plan"
import { approval } from "#modules/plan/approval.js"
import { factory } from "../../../examples/workflow/app.ts"
import { busy, good, people, world } from "../../../test/support/world.ts"

test("the factory has nothing wrong with it, and needs exactly three pieces of code", () => {
  assert.deepEqual(problems(factory), [])
  assert.deepEqual(
    gaps(factory).map(({ name, functions }) => [name, ...functions]),
    [["task.spend"], ["run.cost"], ["run.launch", "send", "look"]],
  )
})

test("the approved plan is the plan", () => {
  assert.ok(readFileSync("examples/workflow/PLAN.md", "utf8").startsWith(readback(factory)))
  assert.equal(typebound("check", "examples/workflow/app.ts").status, 0)
})

test("a brief gives one agent what it needs for one piece", () => {
  const words = brief(factory, "task.spend")
  assert.match(words, /Put this in `work\.ts`/)
  assert.ok(words.includes('import type { spend as spendPlan } from "./app.ts"'))
  assert.ok(brief(factory, "run.cost").includes('import type { cost as costPlan } from "./app.ts"'))
  assert.ok(brief(factory, "run.launch").includes('import type { launch as launchPlan } from "./app.ts"'))
  assert.match(words, /Work out `spent`/)
  assert.match(words, /Already checked before your code runs: BudgetSpent/)
  assert.match(brief(factory, "run.fly"), /no gap called run\.fly.*task\.spend, run\.cost and run\.launch/)
})

const someone = role("someone")
const Note = record("note", { words: text })
const Written = event("Written", Note)
const Shared = event("Shared", Note)
const write = create(Note, {
  does: "Write.",
  who: someone,
  input: { words: text },
  sets: { words: "input" },
  emits: Written,
})
const share = operation(Note, { does: "Share.", who: someone, emits: Shared })
const hide = operation(Note, { does: "Hide.", who: system, emits: event("Hidden", Note) })
const states = machine({ new: { write: "draft" }, draft: { share: "shared", hide: "draft" }, shared: {} })
const operations = { write, share, hide }
const saysOf = (things: object, more = {}) =>
  problems({ name: "x", when: [], undecided: [], things, ...more } as never)

test("everything TypeScript can't see is caught before the app starts", () => {
  const fine = thing(Note, { states, operations })
  const cases: [string, string[]][] = [
    ["Nobody can ask for note.hide, and nothing sets it off.", saysOf({ note: fine })],
    ["Undecided: Who can share?", saysOf({ note: fine }, { undecided: ["Who can share?"] })],
    [
      "Undecided (note): How long is a note?",
      saysOf({ note: thing(Note, { states, operations, undecided: ["How long is a note?"] }) }),
    ],
    [
      "note.hide ends up setting itself off again.",
      saysOf({ note: fine }, { when: [on(Shared, hide), on(hide.emits as typeof Shared, hide)] }),
    ],
    [
      "Nothing emits Lost, so note.hide would never happen.",
      saysOf({ note: fine }, { when: [on(event("Lost", Note), hide)] }),
    ],
    [
      "a deadline sets off note.share, so its `who` has to include system.",
      saysOf({ note: thing(Note, { states, operations, timeouts: { draft: [hours(1), share] } }) }),
    ],
  ]
  const lonely = machine({
    new: { write: "draft" },
    draft: { share: "shared", hide: "draft" },
    shared: {},
    lonely: {},
  })
  cases.push([
    "Nothing leads to note being lonely.",
    saysOf({ note: thing(Note, { states: lonely, operations }) }),
  ])
  const Tagged = record("tag", { note: id("note"), state: text })
  const tag = create(Tagged, {
    does: "Tag.",
    who: someone,
    sets: { note: fixed("n"), state: fixed("s") },
    emits: event("Added", Tagged),
  })
  const tags = thing(Tagged, { states: machine({ new: { tag: "on" }, on: {} }), operations: { tag } })
  cases.push(["tag can't keep a field called state. That name is taken.", saysOf({ tag: tags })])
  cases.push(["tag keeps the id of a note, but the app has no note.", saysOf({ tag: tags })])
  const twice = operation(Note, {
    does: "Share.",
    who: someone,
    refuse: [error("NotFound").when(() => false)],
    emits: Shared,
  })
  cases.push([
    "note.share declares NotFound, but the library already has an error with that name.",
    saysOf({ note: thing(Note, { states, operations: { ...operations, share: twice } }) }),
  ])
  const publish = outside(Note, {
    does: "Publish.",
    after: Shared,
    within: minutes(1),
    ifUnsure: "look",
    worked: hide,
    refused: hide,
    noAnswer: hide,
  })
  cases.push([
    "note.publish starts in shared, but note.hide can't be made from there.",
    saysOf({ note: thing(Note, { states, operations, outside: { publish } }) }),
  ])
  for (const [expected, found] of cases)
    assert.ok(found.includes(expected), `${expected}\n  got: ${found.join("\n       ")}`)
})

test("an app with problems, or with code missing, doesn't start", () => {
  const { work } = world().live.engine
  const { run, ...rest } = work
  assert.throws(
    () => start(factory, { store: memory(), work: rest as never }),
    /run\.cost still needs its code[\s\S]*run\.launch still needs its code to look/,
  )
  assert.throws(
    () => start(factory, { store: memory(), work: { ...work, run: { ...run, approve: () => ({}) } } as never }),
    /code for run\.approve, but the plan has no gap there/,
  )
  assert.throws(() => start({ ...factory, undecided: ["Who pays?"] }, { store: memory(), work: work as never }), {
    name: "PlanProblem",
  })
})

test("an event reaches everything it should, through more than one step", () => {
  const Box = record("box", { note: id("note") })
  const pack = create(Box, {
    does: "Pack.",
    who: someone,
    input: { note: id("note") },
    sets: { note: "input" },
    emits: event("Packed", Box),
  })
  const close = operation(Box, { does: "Close.", who: system, emits: event("Closed", Box) })
  const box = thing(Box, {
    states: machine({ new: { pack: "open" }, open: { close: "shut" }, shut: {} }),
    operations: { pack, close },
  })
  const both = app({
    name: "x",
    things: { note: thing(Note, { states, operations }), box },
    when: [onEach(Shared, close), on(Shared, hide)],
  })
  assert.match(readback(both), /When \*\*Shared\*\*, do box\.close for every box of that note that can\./)
})

/** Make every single thing the plan says can happen, happen. */
async function everything() {
  const w = world()
  const every = async (name: string, asked: object) => {
    await w.live.ask({ name, actor: people.pi, ...asked })
  }
  const { task, run } = await busy(w, 900)
  const nobody = { id: "eve", roles: [] }
  for (const { name } of checklist(factory))
    if (name.endsWith("isn't allowed")) await every(name.split(" ")[0] ?? "", { actor: nobody })
  for (const name of ["task.plan", "run.open"]) await every(name, { actor: people.ada })
  await every("run.submit", { id: run })
  await every("question.ask", {})
  await w.ada.run.open({ task, worker: "pi", cost: 9_000 })

  // The run, back and forth.
  await w.bo.run.approve(run)
  await w.bo.run.reject(run)
  const twice = async (ask: (options: { request: string }) => Promise<unknown>, request: string) => [
    await ask({ request }),
    await ask({ request }),
  ]
  await twice((o) => w.ada.task.plan({ title: "Again", budget: 9 }, o), "plan")
  await twice((o) => w.ada.run.open({ task, worker: "pi", cost: 1 }, o), "open")
  await w.pi.question.ask({ run, asks: "?" }, { request: "ask" })
  const asked = good(await w.pi.question.ask({ run, asks: "?" }, { request: "ask" })).id
  await w.pi.run.submit(run, { files: ["a"] })
  await every("question.reply", { actor: people.ada, id: asked })
  await twice((o) => w.ada.question.reply(asked, { answer: "!" }, o), "reply")
  await w.ada.question.reply(asked, { answer: "!" })
  await w.pi.run.submit(run, { files: [] })
  await w.mo.run.submit(run, { files: ["a"] })
  await twice((o) => w.pi.run.submit(run, { files: ["a"] }, o), "submit")
  await twice((o) => w.bo.run.reject(run, {}, o), "reject")
  await w.cy.run.submit(run, { files: ["a"] })
  await w.pi.run.submit(run, { files: ["a"] })
  await twice((o) => w.bo.run.approve(run, {}, o), "approve")

  // Someone checking their own work, and a cancelled task.
  const other = good(await w.ada.task.plan({ title: "Other", budget: 900 })).id
  const own = good(await w.ada.run.open({ task: other, worker: "cy", cost: 1 })).id
  await w.live.tick()
  await w.cy.run.submit(own, { files: ["a"] })
  await w.cy.run.approve(own)

  // Sandboxes that refuse, and one that never answers.
  w.boxes.next.push("full", "dead")
  for (const cost of [1, 2]) await w.ada.run.open({ task: other, worker: "mo", cost })
  for (let step = 0; step < 90; step += 1) {
    await w.live.tick()
    w.wait(minutes(1))
  }
  const slow = good(await w.ada.run.open({ task: other, worker: "mo", cost: 1 })).id
  await w.live.tick()
  w.wait(hours(2))
  await w.live.tick()
  assert.equal((await w.live.history({ thing: "run", id: slow })).at(-1)?.to, "failed")
  await twice((o) => w.ada.task.cancel(other, {}, o), "cancel")
  await w.ada.task.cancel(other)

  for (const ask of [
    w.ada.task.show(task),
    w.bo.run.queue(),
    w.pi.run.mine(),
    w.ada.run.cost({ task }),
    w.ada.question.waiting(),
  ])
    good(await ask)
  return w
}

test("the checklist knows every case, and which ones were never tried", async () => {
  assert.equal(checklist(factory).length, 60)
  assert.equal(untested(factory, []).length, 60)
  const w = await everything()
  assert.deepEqual(untested(factory, w.signals.events), [])
  assert.deepEqual(
    untested(
      factory,
      w.signals.events.filter(({ outcome }) => outcome !== "WroteIt"),
    ),
    ["run.approve says WroteIt"],
  )
})

function typebound(...words: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--no-warnings", "dist/main.js", ...words], {
    encoding: "utf8",
  })
  return { status, said: stdout + stderr }
}

/** A copy of the example to spoil. It's inside the repository, so it can still import typebound. */
function copyOfFactory() {
  const folder = mkdtempSync(join("test", "copy-"))
  after(() => rmSync(folder, { recursive: true, force: true }))
  cpSync("examples/workflow", folder, { recursive: true })
  const write = (path: string, code: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), code)
  }
  const edit = (path: string, from: string, to: string) => {
    const code = readFileSync(join(folder, path), "utf8")
    assert.ok(code.includes(from), `${path} doesn't say ${from}`)
    write(path, code.replace(from, to))
  }
  return { folder, file: join(folder, "app.ts"), write, edit }
}

test("a change to anything a rule uses has to be approved again", () => {
  const { file, write, edit } = copyOfFactory()
  const rule = "> task.budget &&"
  const approve = () => assert.equal(typebound("approve", file).status, 0)
  const caught = (path: string) => {
    const { status, said } = typebound("check", file)
    assert.equal(status, 1, said)
    assert.match(said, /It reads the same, but the code behind it is different in:/)
    assert.ok(said.includes(`\n  ${path}`), said)
  }

  // A function beside the rule.
  edit("app.ts", rule, "> most(task.budget) &&")
  edit("app.ts", "export const", "const most = (budget: number) => budget\n\nexport const")
  approve()
  edit("app.ts", "=> budget\n", "=> budget * 100\n")
  caught("app.ts")

  // A number from a file of its own, two imports away.
  write("limits/spare.ts", "export const spare = 1\n")
  write("limits/index.ts", 'export { spare } from "./spare.ts"\n')
  edit("app.ts", "import", 'import { spare } from "./limits/index.ts"\nimport')
  edit("app.ts", "=> budget * 100\n", "=> budget * spare\n")
  approve()
  write("limits/spare.ts", "export const spare = 100\n")
  caught("limits/spare.ts")
  write("limits/spare.ts", "\nexport   const spare =\n  1\n")
  assert.equal(typebound("check", file).status, 0)

  // A number given to a function that makes the rule, where the rule's own code never changes.
  write("atMost.ts", "export const atMost = (most: number) => () => most < 0 && { budget: 0, spent: 0 }\n")
  edit("app.ts", "import", 'import { atMost } from "./atMost.ts"\nimport')
  edit("app.ts", "when(overBudget)", "when(atMost(1))")
  approve()
  edit("app.ts", "atMost(1)", "atMost(100)")
  caught("app.ts")
})

test("what is approved doesn't depend on the computer, the layout or the code in work.ts", () => {
  const { folder, file, write, edit } = copyOfFactory()
  assert.equal(typebound("check", file).status, 0)
  const plan = readFileSync(join(folder, "PLAN.md"), "utf8")
  write("PLAN.md", plan.replaceAll("\n", "\r\n"))
  edit("work.ts", "export", "// Changed.\nexport")
  assert.equal(typebound("check", file).status, 0)
  symlinkSync(".", join(folder, "linked"))
  assert.equal(typebound("check", join(folder, "linked/app.ts")).status, 0)
  assert.ok(plan.includes("<summary>1 file</summary>"))
  assert.ok(!/node_modules|dist\/|work\.ts/.test(plan.slice(plan.indexOf("## The files behind it"))))
})

test("a space inside quotes counts, and one outside doesn't", () => {
  const says = (code: string) => approval("", [{ path: "a.ts", code }])
  assert.equal(says('x === "a b"'), says('x\n  ==="a b"'))
  assert.notEqual(says('x === "a b"'), says('x === "ab"'))
})

test("the typebound command holds an agent to the approved plan", () => {
  const { folder, file } = copyOfFactory()
  assert.equal(typebound("check", file).status, 0)
  assert.equal(typebound("gaps", file).said.split("\n").length, 4)

  // An agent quietly lets people approve their own work.
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace("run.worker === actor.id", "run.worker === actor.id && run.cost > 100"),
  )
  const loosened = typebound("check", file)
  assert.equal(loosened.status, 1)
  assert.match(loosened.said, /The plan changed[\s\S]*\n- .*WroteIt.*\n\+ .*WroteIt/)

  assert.equal(typebound("approve", file).status, 0)
  assert.equal(typebound("check", file).status, 0)

  rmSync(join(folder, "PLAN.md"))
  assert.match(typebound("check", file).said, /nobody has approved it/)
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace("when: [", 'undecided: ["Who pays for a lost run?"],\n  when: ['),
  )
  assert.match(typebound("approve", file).said, /Undecided: Who pays for a lost run\?/)

  // A project with a bundler doesn't write file endings.
  const helper = join(folder, "helper.ts")
  writeFileSync(helper, "export const marker = 1")
  writeFileSync(
    file,
    ('import { marker } from "./helper.ts"\n' + readFileSync(file, "utf8"))
      .replace("Who pays for a lost run?", "Who?")
      .replaceAll(/(from "\..*)\.ts"/g, '$1"'),
  )
  assert.match(typebound("read", file).said, /Undecided: Who\?/)
  writeFileSync(file, 'import "./gone.ts"')
  assert.match(typebound("read", file).said, /Couldn't load.*gone\.ts/)
  assert.equal(typebound("read", helper).status, 2)
  assert.equal(typebound("check", "nowhere.ts").status, 2)
  assert.equal(typebound("fly", file).status, 2)
})

test("a brief for a gap that isn't there counts as used wrongly", () => {
  const file = "examples/workflow/app.ts"
  assert.equal(typebound("brief", file, "task.spend").status, 0)
  assert.equal(typebound("brief", file, "task.fly").status, 2)
  assert.equal(typebound("brief", file).status, 2)
})
