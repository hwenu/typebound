import { connect } from "typebound/client"
import type { quick } from "./plan.ts"

type Fetch = (url: string, init?: RequestInit) => Promise<Response>
type Outside = { readonly url: string; readonly fetch: Fetch; readonly sleep: (ms: number) => Promise<unknown> }

/** The same checks for a pretend Convex and a real one. Everything goes in through HTTP. */
export async function exercise({ url, fetch, sleep }: Outside): Promise<string[]> {
  const passed: string[] = []
  const as = (key: string) =>
    connect<typeof quick>({ url, key, fetch: (input, init) => fetch(String(input), init) })
  const ada = as("ada")
  const bo = as("bo")

  function check(what: string, given: unknown, wanted: unknown) {
    const [got, want] = [words(given), words(wanted)]
    if (got !== want) throw new Error(`${what}: wanted ${want} but got ${got}`)
    passed.push(what)
  }

  async function plan(budget = 500) {
    const planned = await ada.task.plan({ title: "Add search", budget })
    if (!planned.ok) throw new Error(JSON.stringify(planned))
    return planned.id
  }

  async function open(task: string, worker: string) {
    const opened = await ada.run.open({ task, worker, cost: 100 })
    if (!opened.ok) throw new Error(JSON.stringify(opened))
    return opened.id
  }

  /** Wait until a worker has a run that is ready to be worked on. */
  async function ready(worker: string, within = 20_000) {
    for (let waited = 0; waited < within; waited += 250) {
      const mine = await as(worker).run.mine()
      if (mine.ok && mine.found[0]) return mine.found[0]
      await sleep(250)
    }
    throw new Error(`${worker} never got a run`)
  }

  check(
    "a stranger is turned away",
    await connect<typeof quick>({ url, fetch: (input, init) => fetch(String(input), init) }).task.show("x"),
    {
      ok: false,
      error: { tag: "NotSignedIn" },
    },
  )

  const task = await plan()
  const run = await open(task, "pi")
  check("a sandbox is launched by itself", (await ready("pi")).sandbox, "sent")
  check("a refusal has its details", await ada.run.open({ task, worker: "pi", cost: 900 }), {
    ok: false,
    error: { tag: "BudgetSpent", budget: 500, spent: 100, in: "task.spend" },
  })
  check("a refusal saves nothing", await ada.run.cost({ task }), { ok: true, cents: 100, tries: 1 })
  check("somebody else's run doesn't exist", await as("mo").run.submit(run, { files: ["a"] }), {
    ok: false,
    error: { tag: "NotFound", thing: "run", id: run },
  })
  const first = await as("pi").run.submit(run, { files: ["a"] }, { request: "one" })
  check(
    "the same request twice gets the first answer",
    await as("pi").run.submit(run, { files: ["a"] }, { request: "one" }),
    { ...first, repeat: true },
  )
  check("asking whether it could work changes nothing", (await bo.could.run.approve(run)).ok, true)
  check(
    "two people at once: one wins",
    (await Promise.all([bo.run.approve(run), bo.run.approve(run)])).map(({ ok }) => ok).sort(),
    [false, true],
  )
  const shown = await ada.task.show(task)
  check("approving closes the task in the same save", shown.ok && shown.state, "done")

  const other = await plan()
  await open(other, "quiet")
  const slow = await open(other, "slow")
  await ready("slow")
  check("a lost answer is looked up", (await ready("quiet")).sandbox, "found")
  for (
    let waited = 0;
    waited < 20_000 && (await as("slow").run.submit(slow, { files: [] })).ok === false;
    waited += 500
  ) {
    const mine = await as("slow").run.mine()
    if (mine.ok && !mine.found.length) break
    await sleep(500)
  }
  const late = await as("slow").run.submit(slow, { files: ["a"] })
  check("a deadline fires by itself", !late.ok && late.error.tag === "WrongState" && late.error.state, "failed")

  const third = await plan()
  await open(third, "a")
  await open(third, "b")
  await Promise.all([ready("a"), ready("b")])
  check("cancelling reaches every run", (await ada.task.cancel(third)).ok, true)
  check(
    "and they have stopped",
    [await as("a").run.mine(), await as("b").run.mine()],
    [
      { ok: true, found: [] },
      { ok: true, found: [] },
    ],
  )

  const listed = await fetch(`${url}/mcp`, {
    method: "POST",
    headers: { authorization: "Bearer pi", "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  })
  const { result } = await listed.json()
  check(
    "an agent gets its own tools",
    result.tools.map(({ name }: { name: string }) => name),
    ["run_submit", "question_ask", "run_mine"],
  )
  return passed
}

/** Convex sorts the names inside an answer, so compare them sorted. */
function words(value: unknown): string {
  return JSON.stringify(value, (_, one) =>
    Object.prototype.toString.call(one) === "[object Object]"
      ? Object.fromEntries(Object.entries(one).sort())
      : one,
  )
}
