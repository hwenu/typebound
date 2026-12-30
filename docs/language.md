# The language

Every word you can use in a plan. The examples come from [the full factory](../test/fixtures/factory).

[Record](#record) · [States](#states) · [Operation](#operation) · [Role](#role) · [Error](#error) · [Event](#event) · [Outside call](#outside-call) · [Read](#read) · [Thing](#thing) · [App](#app) · [Undecided](#undecided) · [What gets checked](#what-gets-checked)

## Record

What a thing keeps.

<!-- from: test/fixtures/factory/run/record.ts -->
```ts
export const Run = record("run", {
  task: id("task"),
  worker: person,
  cost: logged(integer),
  sandbox: optional(text),
  files: optional(list(text)),
  reviewer: optional(person),
  /** Why it stopped, if it did. */
  why: optional(text),
})
```

| Field | Holds |
|---|---|
| `text` | Words. Blank text is refused, so use `optional(text)` if it can be empty |
| `number`, `integer`, `boolean` | What they say. Keep money in `integer`, in its smallest unit |
| `time` | A moment, in milliseconds since 1970 |
| `person` | The id of somebody who uses the app |
| `id("task")` | The id of another thing |
| `choice("low", "high")` | One of a few words |
| `list(text)` | Several of the same |
| `group({ … })` | Several fields together, like one line of an invoice |

You can wrap a field to say more about it:

| Wrapper | Means |
|---|---|
| `optional(field)` | It can be empty. An empty field is `null` |
| `unique(field)` | No two things can share it. The second one is refused with `Taken` |
| `logged(field)` | Safe to put in telemetry. Every other field stays out |
| `described(field, "…")` | A note that agents, the command line and the plan all show |

`list(optional(text))` requires a list and lets any item be `null`, as in `["first", null]`.
With `optional(list(text))`, you can leave out the list or send `null`, but every item must be text.
An optional field you leave out comes back as `null`, even inside a group.

Every thing also has an `id` and a `state`. You don't declare those, and nobody can set them by hand.

## States

Where a thing can be, and the moves that lead out of there.

<!-- from: test/fixtures/factory/run/states.ts -->
```ts
export const states = machine({
  new: { open: "starting" },
  starting: { begin: "working", fail: "failed", lose: "lost", stop: "stopped" },
  working: { submit: "checking", pause: "waiting", giveUp: "failed", stop: "stopped" },
```

- `new` is before it exists. A move from `new` makes one.
- A state with no moves, `{}`, is an end.
- A move can lead back to its own state, like `spend: "open"`. That's a change without going anywhere.
- The same move can start from several states.

## Operation

Something somebody can ask for. `operation()` changes a thing. `create()` makes a new one, and has to say where every field comes from.

<!-- from: test/fixtures/factory/run/operations/submit.ts -->
```ts
export const submit = operation(Run, {
  does: "Hand in the finished files.",
  who: worker.namedIn("worker"),
  input: { files: list(text) },
  refuse: [NoFiles.when(nothingToCheck)],
  sets: { files: "input" },
  emits: RunSubmitted,
})
```

| Part | Says |
|---|---|
| `does` | One sentence. The command line, agents and the plan all show it |
| `who` | One role, or a list |
| `input` | What the caller has to send. Anything extra is refused |
| `refuse` | The business's reasons to say no, checked in this order |
| `sets` | Where each new value comes from |
| `shows` | Fields the caller gets back, beside the id and the state |
| `emits` | What is now true. Every operation has one |

`sets` can say:

| Source | The new value is |
|---|---|
| `"input"` | what the caller sent under the same name |
| `"actor"` | whoever is asking. Only for a `person` |
| `"now"` | the time. Only for a `time` |
| `fixed("low")` | always this |
| `"work"` | worked out by code that somebody writes. This is a gap |

Prefer the first four. Every `"work"` is code that a person has to trust.

## Role

<!-- from: test/fixtures/factory/roles.ts -->
```ts
/** Does the work, one run at a time. */
export const worker = role("worker", { agent: true })
```

- `{ agent: true }` lets an AI hold the role and get tools for it.
- `worker.namedIn("worker")` is only the person named in that field of this thing. To any other worker it doesn't exist: they get the same `NotFound` as for a made-up id.
- `system` is the app itself. Nobody can ask for a `system` operation. Only an event, a deadline or an outside answer can cause it.
- `system.namedIn("worker")` also checks that the person behind the event is the one named there. In the factory, only the worker on a run can pause it by asking a question.

## Error

A named no, with its details.

<!-- from: test/fixtures/factory/run/errors.ts -->
```ts
export const WroteIt = error("WroteIt", { worker: person })
```

An error is joined to a rule with `when`. The rule sees the thing by its own name, the `input`, the `actor` and the time as `now`. It gives back `false`, or the details.

<!-- from: test/fixtures/factory/run/rules.ts -->
```ts
export const reviewerWroteIt = ({ run, actor }: Asking<typeof Run>) =>
  run.worker === actor.id && { worker: run.worker }
```

Use `Asking<typeof Run, { … }>` when the rule needs the input. Use `AskingNew<{ … }>` for a rule on `create()`, where there's no thing yet.

Keep rules small and let them only look. They run in the middle of a save, and again whenever somebody asks `could`.

You never declare `NotAllowed`, `NotFound`, `WrongState`, `BadInput`, `Taken`, `RequestReused` or `Broken`. Those are [worked out for you](how-it-works.md#the-errors-you-dont-declare).

## Event

A fact that is now true, named in the past tense. It carries the thing's own id, and any fields you name.

<!-- from: test/fixtures/factory/run/events.ts -->
```ts
export const RunOpened = event("RunOpened", Run, ["task", "cost"])
```

What an event leads to is written in the app, not in the event. The two sides never know about each other.

<!-- from: test/fixtures/factory/factory.ts -->
```ts
  when: [
    on(RunOpened, task.spend),
    on(RunApproved, task.finish),
    on(QuestionAsked, run.pause),
    on(QuestionAnswered, run.resume),
    onEach(TaskCancelled, run.stop),
  ],
```

- `on` does the operation once, to the thing the event points at. `RunOpened` carries a task's id, so `task.spend` knows which task.
- `onEach` does it to every thing that belongs to this one and can make the move. Cancelling a task stops all of its runs that are still going, and leaves the finished ones alone.
- The input comes from fields with the same names. `RunOpened` carries `cost`, and `task.spend` asks for `cost`. If one is missing, it doesn't compile.
- If a thing holds two ids of the same kind, say which one with `{ by: "field" }`.

All of it is one save. If anything it leads to says no, nothing happened.

## Outside call

Work beyond the database: a sandbox, a model, a bank, an email.

<!-- from: test/fixtures/factory/run/outside/launch.ts -->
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

| Part | Says |
|---|---|
| `after` | The event that starts it |
| `sends` | The only fields the outside world gets to see, beside the id |
| `gives` | What comes back when it worked |
| `within` | How long before the answer counts as lost |
| `ifUnsure` | What to do about a lost answer |
| `worked`, `refused`, `noAnswer` | The move for each ending. `refused` can pass on `why` |

`ifUnsure: "look"` asks the service what happened, and never sends twice. `ifUnsure: "send again"` sends again with the same key, and is only safe if the service ignores a key it has already seen.

It needs code, because only you know your sandbox service. It can only end in one of three ways:

```ts
// launch.ts
import { noAnswer, refused, worked, type Work } from "typebound"
import type { launch as plan } from "./factory/run/outside/launch.ts"

export const launch: Work<typeof plan> = {
  async send({ sends, key, signal, traceparent }) {
    const headers = { "idempotency-key": key, traceparent }
    const response = await fetch(`https://sandboxes.example.com/start/${sends.task}`, { method: "POST", headers, signal })
    if (response.status === 409) return refused("No sandbox is free")
    return response.ok ? worked({ sandbox: await response.text() }) : noAnswer()
  },

  async look({ key, signal }) {
    const response = await fetch(`https://sandboxes.example.com/started-by/${key}`, { signal })
    return response.ok ? worked({ sandbox: await response.text() }) : noAnswer()
  },
}
```

Say `refused` only when you're sure it didn't happen. If your code throws, or takes too long, it counts as no answer.

## Read

Looks, and changes nothing. There are three kinds.

**One thing, by its id.** Say what it `shows`:

<!-- from: test/fixtures/factory/task/task.ts -->
```ts
const show = read(Task, { does: "Look at one task.", who: manager, shows: ["title", "budget", "spent"] })
```

**Every one that matches.** Add a `where`. You get the newest 200:

<!-- from: test/fixtures/factory/run/reads/mine.ts -->
```ts
export const mine = read(Run, {
  does: "The runs that are yours to do.",
  who: worker,
  where: { state: ["working", "waiting"], worker: "actor" },
  shows: ["task", "sandbox"],
})
```

**An answer that has to be worked out.** Say what it `gives`. This is a gap, so somebody writes the code:

<!-- from: test/fixtures/factory/run/reads/cost.ts -->
```ts
export const cost = read(Run, {
  does: "What a task has cost so far, and over how many tries.",
  who: manager,
  input: { task: id("task") },
  gives: { cents: integer, tries: integer },
})
```

<!-- from: test/fixtures/factory/run/work/cost.ts -->
```ts
export const cost: Work<typeof plan> = async ({ input, find }) => {
  const runs = await find(Run, { task: input.task })
  return { cents: runs.reduce((total, run) => total + run.cost, 0), tries: runs.length }
}
```

## Thing

Puts one thing together. This is the page to read to know everything a run can do.

<!-- from: test/fixtures/factory/run/run.ts -->
```ts
export const run = thing(Run, {
  states,
  operations: { open, begin, fail, lose, submit, pause, resume, approve, reject, giveUp, stop },
  outside: { launch },
  timeouts: { working: [hours(2), giveUp] },
  reads: { queue, mine, cost },
})
```

`timeouts` says how long it can stay in a state, and the move it makes when time is up. `seconds`, `minutes`, `hours` and `days` are there to help. The clock starts again each time it enters the state.

## App

Every thing, and what leads to what. See [`factory.ts`](../test/fixtures/factory/factory.ts). An app never holds two things with the same name, and each thing is listed under its record's name.

## Undecided

Both `thing()` and `app()` take a list of open questions:

```ts
// drafting.ts
import { app } from "typebound"
import { gaps, problems } from "typebound/plan"
import { factory } from "./factory/factory.ts"

const draft = app({ ...factory, undecided: ["Who pays for a sandbox that was lost?"] })
console.log(problems(draft))
console.log(gaps(draft).map(({ name }) => name))
```

<!-- prints: drafting.ts -->
```js
[ 'Undecided: Who pays for a sandbox that was lost?' ]
[ 'task.spend', 'run.cost', 'run.launch' ]
```

The app won't start while there is one. It's how an agent says "I don't know" instead of making something up.

## What gets checked

**TypeScript** checks the parts against each other as you write: that every move has an operation, every error its details, every event what the next operation needs, and every gap the right shape. [`test/mistakes.ts`](../test/mistakes.ts) is the full list, one mistake after another.

**`typebound check`** and `start()` find what TypeScript can't see:

- a state nothing leads to
- an operation nobody can ask for and nothing sets off
- events that go round in circles
- an outside call or a deadline with an ending that can't happen from there
- a question still waiting for an answer

`typebound check` also compares the plan with `PLAN.md`, the one that was approved: its words, and every file it's made of.

`start()` also finds code that's missing, or that no gap asked for. An app with any of these doesn't start, and you get all of them at once.
