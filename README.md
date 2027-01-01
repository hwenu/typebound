# Typebound

**Write down what your app does. Get most of the app.**

You describe the business once, in a small language made of TypeScript: what exists, which states it goes through, who may do what, every way it can say no, and what happens next. That description is the program. Typebound runs it.

From the same description you get a typed SDK, an HTTP API, a command line, tools for AI agents, a test checklist, a simulator, diagrams and all of your telemetry. Nobody writes those, so nobody can forget a piece of them.

```sh
bun add typebound
```

It needs Node 22.18 or later, and has no dependencies.

[Why](#why-it-exists) · [The seven words](#the-seven-words) · [Build one](#build-one) · [What falls out](#what-falls-out) · [Errors](#every-way-it-can-end) · [Four signals](#four-signals) · [With agents](#building-with-agents) · [For real](#running-it-for-real) · [Limits](#what-it-doesnt-do)

## Why it exists

You agree a plan with a coding agent. Errors are named, everything has telemetry, there is one way to do things. It goes well until it doesn't. Somewhere in the fortieth file it throws a bare `Error`, skips a check, or invents a second way to approve something. The plan was a document, and code is free to drift from a document.

Here the plan is code. This is a whole operation:

<!-- from: examples/workflow/app.ts -->
```ts
export const approve = operation(Run, {
  does: "Accept the work.",
  who: reviewer,
  refuse: [WroteIt.when(reviewerWroteIt)],
  sets: { reviewer: "actor" },
  emits: RunApproved,
})
```

There is no function body where things can go wrong. Checking who is asking, checking the state, saving everything or nothing, ignoring a repeated request, writing the history and sending telemetry all happen without anybody writing them.

What's left for an agent to write is a short list of gaps, each a small function with an exact type. A plan with a hole in it doesn't start.

## The seven words

| Word | What it is | In a software factory |
|---|---|---|
| **Thing** | Something the app keeps | a task, a run |
| **States** | Where a thing can be, and which moves lead out of there | working → checking → approved |
| **Operation** | Something somebody can ask for. A **read** is one that changes nothing | submit, approve |
| **Error** | A named no, with its details | `WroteIt { worker }` |
| **Event** | A fact that is now true. It can set off the next operation | `RunApproved` finishes the task |
| **Role** | Who may ask. A person or an agent | manager, worker, reviewer |
| **Outside call** | Work beyond the database. It ends as worked, refused or no answer | start a sandbox |

You write the states first, because they decide which operations have to exist. The two are joined by name: a move called `approve` needs an operation called `approve`, and the other way round.

## Build one

A small software factory. A manager plans a task with a budget. An agent does the work in a *run*. A different agent checks it. Approving the run finishes the task.

Every file below is real. Put them in a folder and it runs. The [full version](examples/workflow) adds sandboxes, deadlines and questions for a person.

### 1. Read the workflow first

Keep the plan in one file. Start with the events that connect tasks and runs. Append the remaining blocks in order, then call the function once the definitions exist.

```ts
// app.ts
import { app, create, error, event, fixed, id, integer, list, logged, machine, on, operation, optional, person, read, record, role, system, text, thing, type Asking } from "typebound"

function defineFactory() {
  return app({
    name: "factory",
    things: { task, run },
    when: [
      on(RunOpened, task.spend),
      on(RunApproved, task.finish),
    ],
  })
}
```

### 2. Who can act

```ts
// app.ts, at the end
export const manager = role("manager")
export const worker = role("worker", { agent: true })
export const reviewer = role("reviewer", { agent: true })
```

### 3. Records and their allowed moves

```ts
// app.ts, at the end
export const Run = record("run", {
  task: id("task"),
  worker: person,
  cost: integer,
  files: optional(list(text)),
  reviewer: optional(person),
})

export const Task = record("task", {
  title: text,
  budget: logged(integer),
  spent: logged(integer),
})

export const runStates = machine({
  new: { open: "working" },
  working: { submit: "checking" },
  checking: { approve: "approved", reject: "working" },
  approved: {},
})

export const taskStates = machine({
  new: { plan: "open" },
  open: { spend: "open", finish: "done" },
  done: {},
})
```

### 4. Refusals and events

```ts
// app.ts, at the end
export const NoFiles = error("NoFiles")
export const WroteIt = error("WroteIt", { worker: person })

export const BudgetSpent = error("BudgetSpent", { budget: logged(integer), spent: logged(integer) })

type Handing = Asking<typeof Run, { readonly files: readonly string[] }>

export const nothingToCheck = ({ input }: Handing) => input.files.length === 0 && {}
export const reviewerWroteIt = ({ run, actor }: Asking<typeof Run>) =>
  run.worker === actor.id && { worker: run.worker }

export const overBudget = ({ task, input }: Asking<typeof Task, { readonly cost: number }>) =>
  task.spent + input.cost > task.budget && { budget: task.budget, spent: task.spent }

export const RunOpened = event("RunOpened", Run, ["task", "cost"])
export const RunSubmitted = event("RunSubmitted", Run)
export const RunApproved = event("RunApproved", Run, ["task"])
export const RunRejected = event("RunRejected", Run)

export const TaskPlanned = event("TaskPlanned", Task)
export const TaskCharged = event("TaskCharged", Task)
export const TaskFinished = event("TaskFinished", Task)
```

### 5. Create and change records

```ts
// app.ts, at the end
export const open = create(Run, {
  does: "Give a task to a worker, with the money this try may use.",
  who: manager,
  input: { task: id("task"), worker: person, cost: integer },
  sets: { task: "input", worker: "input", cost: "input" },
  emits: RunOpened,
})

export const plan = create(Task, {
  does: "Add something to build, with the most it may cost.",
  who: manager,
  input: { title: text, budget: integer },
  sets: { title: "input", budget: "input", spent: fixed(0) },
  emits: TaskPlanned,
})

export const submit = operation(Run, {
  does: "Hand in the finished files.",
  who: worker.namedIn("worker"),
  input: { files: list(text) },
  refuse: [NoFiles.when(nothingToCheck)],
  sets: { files: "input" },
  emits: RunSubmitted,
})

export const approve = operation(Run, {
  does: "Accept the work.",
  who: reviewer,
  refuse: [WroteIt.when(reviewerWroteIt)],
  sets: { reviewer: "actor" },
  emits: RunApproved,
})

export const reject = operation(Run, {
  does: "Send it back to be done again.",
  who: reviewer,
  emits: RunRejected,
})

export const finish = operation(Task, {
  does: "Close the task.",
  who: system,
  emits: TaskFinished,
})

export const spend = operation(Task, {
  does: "Set money aside for a run.",
  who: system,
  input: { cost: integer },
  refuse: [BudgetSpent.when(overBudget)],
  sets: { spent: "work" },
  emits: TaskCharged,
})
```

### 6. Queries and the finished app

```ts
// app.ts, at the end
export const queue = read(Run, {
  does: "The runs waiting to be checked.",
  who: reviewer,
  where: { state: "checking" },
  shows: ["task", "worker", "files"],
})

export const show = read(Task, { does: "Look at one task.", who: manager, shows: ["title", "budget", "spent"] })

export const run = thing(Run, {
  states: runStates,
  operations: { open, submit, approve, reject },
  reads: { queue },
})

export const task = thing(Task, {
  states: taskStates,
  operations: { plan, spend, finish },
  reads: { show },
})

export const factory = defineFactory()
```

### 7. Fill the gaps

```console
$ npx typebound gaps app.ts
task.spend  work.ts
```

One gap, so one function to write:

```ts
// work.ts
import type { Work } from "typebound"
import type { spend as spendPlan } from "./app.ts"

export const spend: Work<typeof spendPlan> = ({ task, input }) => ({ spent: task.spent + input.cost })
```

It can only give back `spent`. It can't touch another field, set the state, or wait for the network. This is all the hand-written code in the app.

### 8. Run it

```ts
// main.ts
import { start } from "typebound"
import { memory } from "typebound/memory"
import { collect } from "typebound/signals"
import { factory } from "./app.ts"
import { spend } from "./work.ts"

const signals = collect()
const live = start(factory, { store: memory(), work: { task: { spend } }, telemetry: [signals] })

const ada = live.as({ id: "ada", roles: ["manager"] })
const pi = live.as({ id: "pi", roles: ["worker"] })
const bo = live.as({ id: "bo", roles: ["reviewer"] })

async function day() {
  const task = await ada.task.plan({ title: "Add search", budget: 500 })
  if (!task.ok) return task.error
  const run = await ada.run.open({ task: task.id, worker: "pi", cost: 200 })
  if (!run.ok) return run.error

  console.log("too early:", await bo.run.approve(run.id))
  console.log("too much: ", await ada.run.open({ task: task.id, worker: "pi", cost: 900 }))
  console.log("submit:   ", await pi.run.submit(run.id, { files: ["search.ts"] }))
  console.log("approve:  ", await bo.run.approve(run.id))
  return ada.task.show(task.id)
}

console.log("the task: ", await day())
```

`node main.ts` prints:

<!-- prints: main.ts -->
```js
too early: {
  ok: false,
  error: { tag: 'WrongState', state: 'working', allows: [ 'submit' ] }
}
too much:  {
  ok: false,
  error: { tag: 'BudgetSpent', budget: 500, spent: 200, in: 'task.spend' }
}
submit:    {
  ok: true,
  id: '…',
  state: 'checking',
  repeat: false
}
approve:   {
  ok: true,
  id: '…',
  state: 'approved',
  repeat: false
}
the task:  {
  ok: true,
  id: '…',
  state: 'done',
  title: 'Add search',
  budget: 500,
  spent: 200
}
```

Look at the second one. Nobody told `run.open` about budgets. It sets off `task.spend`, so it can fail the way `task.spend` can, and `in` says where the no came from. TypeScript knows that too:

```ts
// words.ts
import { match, type Client } from "typebound"
import type { factory } from "./app.ts"

type Opened = Awaited<ReturnType<Client<typeof factory>["run"]["open"]>>

export const words = (answer: Opened) =>
  match(answer, {
    ok: () => "Pi is on it.",
    BudgetSpent: ({ budget, spent }) => `Only ${budget - spent} of ${budget} is left.`,
    NotFound: ({ thing }) => `There is no such ${thing}.`,
    WrongState: ({ state }) => `That task is already ${state}.`,
    NotAllowed: () => "Only a manager can do that.",
    BadInput: ({ problems }) => problems.map(({ field, needs }) => `${field} needs ${needs}`).join(", "),
    RequestReused: () => "That request was already used for something else.",
    Broken: ({ trace }) => `Something broke. Nothing was saved. Look for ${trace}.`,
  })
```

Leave one out and it doesn't compile. Add one that can't happen and it doesn't compile either. If somebody adds an error to `task.spend` next month, this file stops compiling until it's handled.

## What falls out

All of this comes from `app.ts`. There is nothing to generate or keep in step.

### An HTTP API and an SDK

```ts
// server.ts
import { createServer } from "node:http"
import { start } from "typebound"
import { http } from "typebound/http"
import { listener } from "typebound/node"
import { sqlite } from "typebound/sqlite"
import { factory } from "./app.ts"
import { personFor } from "./sign-in.ts"
import { spend } from "./work.ts"

const live = start(factory, { store: sqlite(factory, "factory.db"), work: { task: { spend } } })

const handle = http(live, { who: (request) => personFor(request.headers.get("authorization")) })

createServer(listener(handle)).listen(3000, () => console.log("Ready on http://localhost:3000"))
```

Start it with `node server.ts`. `handle` takes a `Request` and gives back a `Response`, so Hono, Next, Bun, Deno, Workers and Convex can use it without the last line.

```ts
// sdk.ts
import { connect } from "typebound/client"
import type { factory } from "./app.ts"

const me = connect<typeof factory>({ url: "https://factory.example.com", key: "my key" })
const answer = await me.run.approve("the run's id")
```

It's the same shape as `live.as(...)`, with the same errors, plus `NotSignedIn` and `NoAnswer`. Only the type is imported, so none of your server code ends up in the caller's bundle. Lost connections are retried with the same request id, so a retry never does something twice.

For other languages, `openapi(factory)` describes the same API.

<details>
<summary>The sign-in code is yours. Any function from a request to a person will do.</summary>

```ts
// sign-in.ts
import type { Actor } from "typebound"

const people: Record<string, Actor> = {
  "Bearer ada-key": { id: "ada", roles: ["manager"] },
  "Bearer pi-key": { id: "pi", roles: ["worker"] },
}

export const personFor = (key: string | null): Actor | null => people[key ?? ""] ?? null
```

</details>

### A command line

```ts
// cli.ts
import { commandLine } from "typebound/cli"
import { factory } from "./app.ts"

const command = commandLine(factory, process.env)
const { code, text } = await command(process.argv.slice(2))
console.log(text)
process.exitCode = code
```

```console
$ node cli.ts
factory <thing> <operation> [id] [--field value]

  task plan         Add something to build, with the most it may cost.
  run open          Give a task to a worker, with the money this try may use.
  run submit <id>   Hand in the finished files.
  run approve <id>  Accept the work.
  run reject <id>   Send it back to be done again.
  task show <id>    Look at one task.
  run queue         The runs waiting to be checked.

FACTORY_URL says where the app is, and FACTORY_KEY says who you are.
```

```console
$ node cli.ts run open --help
factory run open
Give a task to a worker, with the money this try may use.

  --task       the id of a task
  --worker     a person's id
  --cost       a whole number

  --could      only ask whether it would work
  --request    an id of your own, so sending it twice does it once

It can say no with BudgetSpent.
```

With the server from above running:

<!-- with: server.ts -->
```console
$ export FACTORY_URL=http://localhost:3000 FACTORY_KEY=ada-key
$ node cli.ts task plan --title "Add search" --budget 500
{
  "ok": true,
  "id": "…",
  "state": "open",
  "repeat": false
}
```

### Tools for agents, limited by role

```ts
// tools.ts
import { tools } from "typebound/agents"
import { factory } from "./app.ts"

for (const id of ["worker", "reviewer", "manager"]) {
  const mine = tools(factory, { id, roles: [id] })
  console.log(id, mine.map(({ name }) => name))
}
```

<!-- prints: tools.ts -->
```js
worker [ 'run_submit' ]
reviewer [ 'run_approve', 'run_reject', 'run_queue' ]
manager []
```

A worker never sees `run_approve`. If it tries anyway, it's refused and recorded like anybody else, because the role is checked again on every call. A manager gets nothing, because the plan didn't say an agent may be one.

`mcp(live, { who })` serves these as an MCP server. An agent connects with a key, and your server decides which role that key has. The agent can't claim another one.

### "Could I do this now?"

```ts
// main.ts, at the end
const unknown = await bo.could.run.approve("no such run")
console.log("could I?  ", unknown.ok ? "yes" : unknown.error.tag)
```

<!-- prints: main.ts -->
```js
could I?   NotFound
```

It runs every check and saves nothing. Anything can ask it: a program, an agent, or whatever draws your buttons.

### A checklist for your tests

The plan already says everything that can happen. So it can tell you what your tests never tried:

```ts
// main.ts, at the end
import { untested } from "typebound/plan"

const missing = untested(factory, signals.events)
console.log(`never tried: ${missing.length}, such as`, missing.slice(0, 4))
```

<!-- prints: main.ts -->
```js
never tried: 22, such as [
  "task.plan refuses somebody who isn't allowed",
  'task.plan happens once when the same request is sent twice',
  'task.plan refuses bad input',
  "run.open refuses somebody who isn't allowed"
]
```

Make that list empty in a test, and everything the plan describes has happened at least once.

### A simulator

You've been using it. `memory()` runs the real rules on a pretend database. Give `start` your own `clock` and you can skip a week in a test.

### The plan in plain English

```console
$ npx typebound read app.ts
…
### run.approve

checking → approved. Accept the work. Only a reviewer. Says no with **WroteIt** (worker) when `reviewerWroteIt` [0acedb04]. Sets `reviewer` to whoever asked. Then **RunApproved**, which sets off task.finish.
…
```

It includes a diagram of every machine:

```mermaid
stateDiagram-v2
  [*] --> working: open
  working --> checking: submit
  checking --> approved: approve
  checking --> working: reject
```

## Every way it can end

Nothing is thrown at a caller. You get `{ ok: true, … }` or `{ ok: false, error }`, and every error is named and typed. They come in five groups, and the group tells you what to do about it.

| Group | Means | Errors | Does it need fixing? |
|---|---|---|---|
| **business** | A rule in your plan said no | yours, such as `WroteIt`, `BudgetSpent` | No. The app is working |
| **now** | Not possible as things stand | `NotAllowed`, `NotFound`, `WrongState`, `Taken` | No |
| **input** | It was asked wrongly | `BadInput`, `RequestReused` | By the caller |
| **outside** | Something else didn't answer | `NoAnswer` | Maybe. Watch how often |
| **bug** | The code broke. Nothing was saved | `Broken { trace }` | **Yes. Wake somebody** |

You declare the first group. The library works out the rest. A bug tells the caller nothing except a trace to look for, and the real error goes to your `onBroken`.

### When the outside world goes quiet

A sandbox, a model or a bank can do the work and still never answer. Code usually guesses. A plan has to say:

<!-- from: examples/workflow/app.ts -->
```ts
export const launch = outside(Run, {
  does: "Start a sandbox for the worker.",
  after: RunOpened,
  sends: ["task", "worker"],
  gives: { sandbox: logged(text) },
  within: minutes(10),
  ifUnsure: "look",
  worked: begin,
  refused: fail,
  noAnswer: lose,
})
```

All three endings are moves in the machine, and leaving one out doesn't compile. With `ifUnsure: "look"` it only ever looks up what happened to the first try. It never sends twice.

## Four signals

You get all four without writing a line of logging.

| Signal | What it is | The question it answers |
|---|---|---|
| **Wide event** | One row with everything about one attempt | What happened? |
| **Trace** | The same attempt as a tree of timed steps, called spans | Which step was slow, or broke? |
| **Metrics** | The rows added up | Is it healthy? |
| **History** | Who changed what, saved with the change itself | Can you prove it? |

Start with the wide event. The one from the refused run in the tutorial has all of this in it:

```ts
// main.ts, at the end
const refused = signals.events.find((event) => event.outcome === "BudgetSpent")
if (refused) {
  const { name, who, outcome, group, in: where, logged } = refused
  console.log({ name, who, outcome, group, in: where, logged })
}
```

<!-- prints: main.ts -->
```js
{
  name: 'run.open',
  who: 'ada',
  outcome: 'BudgetSpent',
  group: 'business',
  in: 'task.spend',
  logged: { budget: 500, spent: 200 }
}
```

There's also the time, how long it took, the states, the request and the trace. A refusal is recorded like anything else, and never as a failure.

- **Private by default.** `budget` is there because the plan says `logged(integer)`. The title isn't, because the plan doesn't say so.
- **History can't be lost.** Telemetry can: a collector goes down, a process dies. History is saved in the same transaction as the change, so there's never one without the other.
- **They're checked against each other.** `audit()` compares all four and reports anything missing, repeated or in the wrong place.

`otlp({ url, service })` sends them to anything that speaks OpenTelemetry.

## Building with agents

You say what you want. The agent writes the plan. You read it back in plain English and correct it. Only then does anybody write code.

1. **The agent writes the plan** as the last part of its spec. Whatever you haven't decided, it lists under `undecided` instead of guessing. An app with an open question doesn't start.
2. **You read it.** `npx typebound read app.ts`
3. **You approve it.** `npx typebound approve app.ts` saves what you read as `PLAN.md`.
4. **Agents fill the gaps**, one each. `npx typebound brief app.ts task.spend` prints everything one agent needs, and nothing else.
5. **CI holds them to it.** `npx typebound check app.ts` fails if the plan is unsound, or isn't the one you approved.

```console
$ npx typebound brief app.ts task.spend
# Write the code for task.spend

Set money aside for a run.

Put this in `work.ts`:
…
- Already checked before your code runs: BudgetSpent.
- It runs in the middle of a save, so it can't wait for anything. If it needs the network, the plan needs an outside call.
…
- Don't change the plan. If the plan is wrong or unclear, stop and say so.
- Don't add logging, metrics or checks on who is asking. They already happen.
```

An agent that changes the plan to make its job easier shows up in step 5. `PLAN.md` ends with a fingerprint of every file the plan is made of, so that includes changes the words can't show, such as a limit that a rule imports from another file.

- **Keep `start` and `work.ts` out of `app.ts`.** Otherwise writing that code counts as changing the plan.
- **Installed packages aren't covered.** Your lockfile holds those.
- **An agent could still run `approve` itself.** Make changes to `PLAN.md` need your review, with a `CODEOWNERS` file for example.

These are some of the mistakes that don't compile. The test suite makes [each of them](test/mistakes.ts) and checks that TypeScript refuses it:

- a move with no operation, or an operation no state allows
- an error without its details, or a caller that ignores one
- code that sets the state, or a field the plan didn't give it
- going to the network in the middle of a save
- an outside call with no plan for silence
- an event that can't say which thing to change

## Keep it tidy

[The complete plan](examples/workflow/app.ts) opens with the event links. Follow the task, run and question sections for the details. The [work implementations](examples/workflow/work.ts) import the plan. Keeping that dependency in one direction lets you change an implementation without changing what was approved.

## Running it for real

| You need | Use |
|---|---|
| Tests, or trying things out | `memory()` from `typebound/memory` |
| One server and a file | `sqlite(app, path)` from `typebound/sqlite` |
| In the browser | `indexeddb(app, name)` from `typebound/indexeddb` |
| Cloudflare | `durable(app, ctx.storage, …)` from `typebound/cloudflare`, in a Durable Object |
| Convex | `tables(app)` and `serve(app, …)` from `typebound/convex` |
| Another database | Four functions and a transaction |

Deadlines and outside calls are saved with the change that caused them, so a crash can't lose them. On a server, `live.keepGoing()` does whatever is due. On Convex its own scheduler does, and on Cloudflare the object's alarm.

[Running it for real](docs/running.md) covers all of these, with sign-in, companies that can't see each other, and telemetry.

## What it doesn't do

- **It doesn't draw anything.** It has no idea what a screen is.
- **It doesn't sign people in.** You tell it who is asking.
- **It can't tell you the plan is right.** A wrong plan is carried out perfectly. That's why the plan is short, and why you read it before anybody builds it.
- **It can't make you look at an answer.** TypeScript stops you using a result you haven't checked, but not throwing the whole answer away.
- **It doesn't check code beyond its edges.** What your code gives back is checked. Whether your sum is the right sum is up to your tests.
- **It isn't for heavy reading.** A list gives back the newest 200. Search and reports belong in your database.

## Read more

- [The language](docs/language.md): every word you can use in a plan
- [How it works](docs/how-it-works.md): what happens between asking and the answer
- [Running it for real](docs/running.md): databases, sign-in, agents, telemetry
- [A software factory](examples/factory/README.md): a manager agent that runs a board and creates other agents
- [The full workflow](examples/workflow) and [its approved plan](examples/workflow/PLAN.md)

The [releases from 0.1.0 to 0.3.0](https://github.com/hwenu/typebound/releases) that were shared before this was on npm are an earlier library with the same name. Nothing written for them works with this one.

## Licence

[MIT](LICENSE). Use it in anything, including things you sell.
