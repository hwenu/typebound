# How it works

What happens between somebody asking and the answer they get.

[Asking](#asking) · [One save](#one-save) · [Asking twice](#asking-twice) · [The errors you don't declare](#the-errors-you-dont-declare) · [The outside world](#the-outside-world) · [Deadlines](#deadlines) · [Signals](#signals) · [What holds it together](#what-holds-it-together)

## Asking

There's one way in. Your own code, HTTP, the SDK, the command line and an agent's tools all end up at the same place, so none of them can skip a step.

```mermaid
flowchart TD
  A[Somebody asks] --> B{May they?}
  B -- no --> N1[NotAllowed]
  B -- yes --> C{Is the input right?}
  C -- no --> N2[BadInput]
  C -- yes --> D{Seen this request before?}
  D -- yes --> R[The first answer again]
  D -- no --> E{Is it there, and theirs?}
  E -- no --> N3[NotFound]
  E -- yes --> F{Does its state allow it?}
  F -- no --> N4[WrongState]
  F -- yes --> G{Do the rules allow it?}
  G -- no --> N5[Your error]
  G -- yes --> H[Work out the new values]
  H --> I[Do everything it sets off, the same way]
  I -- any no --> N6[That error. Nothing is saved]
  I -- all fine --> J[Save it all, with its history]
```

The order matters. Who you are comes first, so a stranger learns nothing about what's inside. The state comes before the rules, so a rule never has to think about states.

An event's operations go through the same steps as the first one. They can be refused, and they can set off more.

## One save

Changes wait in a draft. Each step reads the draft, so the second operation sees what the first one did. When everything has said yes, the draft is saved in one database transaction. If anything says no, or breaks, the draft is thrown away.

So there's no "opened the run but couldn't charge the task". Either both happened or neither did.

`could` does all of this and then throws the draft away on purpose. That's why its answer is the real one, as of now.

## Asking twice

Networks drop answers. Send a `request` id with anything that matters, and sending it again is safe:

- **Same request, same content:** you get the answer to the first one. It doesn't happen again. That's the answer as it was then, even if the thing has changed or been handed to somebody else since.
- **Same request, different content:** `RequestReused`. Somebody made a mistake.

The SDK does this by itself. A request that was refused isn't remembered, so you can try it again later.

## The errors you don't declare

| Error | When | Details |
|---|---|---|
| `NotAllowed` | None of their roles may ask for this | `needs`: the roles that may |
| `NotFound` | It isn't there, or isn't theirs. You can't tell which | `thing`, `id` |
| `WrongState` | The machine has no such move from here | `state`, and what it `allows` |
| `BadInput` | The input doesn't fit the plan | every one of the `problems`, by field |
| `Taken` | A `unique` value is already used | `field` |
| `RequestReused` | The request id was used for something else | |
| `Broken` | A bug. Nothing was saved | `trace`, to find it with |

If an error came from something further down the line, `in` names the operation that said it.

Only the ones that can happen are in the type. A read without input can't say `BadInput`, so you're never asked to handle it.

`Broken` covers code that throws, code that gives back the wrong thing, and a database that fails. The caller gets a trace id and nothing else. `onBroken` gets the real error.

If you've used Effect, the promise will sound familiar: every way it can fail is in the type. You don't have to write your app in a new style to get it.

## The outside world

A call to another service can't be part of a database save. So the plan saves a note that the call has to be made, in the same transaction as the change that caused it. If the server dies a moment later, the note is still there.

Then a worker picks the note up:

1. It marks the call as taken *before* making it. If the worker dies half way, the next one knows it may already have been sent.
2. It makes the call, with a key that stays the same for every try.
3. The answer becomes one of the three moves in the plan: `worked`, `refused` or `noAnswer`.

If no answer comes in time, it isn't guessed. With `ifUnsure: "look"` it asks what happened after 5 seconds, 30 seconds, 2 minutes, 10 minutes and an hour. After that it makes the `noAnswer` move, and somebody has to look. Nothing was sent twice.

If another worker takes over, only that worker can save the answer or set the next wait. A reply from the first worker shows up in the signals as a repeat.

Two things can go wrong with timing, and both are covered:

- **It's no longer wanted before it starts.** The task was cancelled first. The call is never made.
- **It's no longer wanted when it answers.** The run moved on while the sandbox was starting. Nothing moves, but the answer goes into the history. Something outside is running, and now you know which one.

A call can span several states that all allow its move. Once a state rules it out, coming back doesn't revive it. If your plan lets you cancel and reopen a task, a lookup can still tell you what happened to the old call without charging the reopened task.

With `ifUnsure: "send again"` there's nothing to look up. A call that may have been sent before the task was cancelled isn't sent again. It ends as `noAnswer` in the history, so somebody can check.

## Deadlines

A deadline is saved when a thing enters the state, in the same way. When it comes due, it only counts if the thing never left. A run that was sent back for another go gets a fresh deadline, and the old one does nothing.

## Signals

Each attempt gives off one **wide event** and one or more **spans**, whether it worked or not. A repeated request and a `could` are marked as such, so they never look like something new. If a caller sends a `traceparent` header, its trace carries on through your app and out to the services you call.

What may be in them is strict:

- Fields only if the plan says `logged(…)`. This goes for input, saved values, error details and what outside calls give back.
- For a bug, the kind of error and where it happened. Never its message, because messages tend to hold somebody's data.

**Metrics** use only names from the plan as labels. No ids and no people, so they can't grow out of hand.

If a place you send signals to breaks, the work carries on.

**History** isn't telemetry. It's saved with the change, and it holds every value that changed, private ones included. Treat it like the rest of your database.

```ts
// proof.ts
import { start } from "typebound"
import { memory } from "typebound/memory"
import { audit, collect, metrics } from "typebound/signals"
import { factory } from "./factory/app.ts"
import { cost, launch, spend } from "./factory/work.ts"

const signals = collect()
const numbers = metrics()
const sandboxes = { start: async () => ({ id: "box-1" }), find: async () => null }
const live = start(factory, {
  store: memory(),
  work: { task: { spend }, run: { cost, launch: launch(sandboxes) } },
  telemetry: [signals, numbers],
})

const ada = live.as({ id: "ada", roles: ["manager"] })
const task = await ada.task.plan({ title: "Add search", budget: 500 })
if (task.ok) await ada.run.open({ task: task.id, worker: "pi", cost: 200 })
if (task.ok) await ada.run.open({ task: task.id, worker: "pi", cost: 900 })
await live.tick()

const steps = task.ok ? await live.history({ thing: "task", id: task.id }) : []
console.log(steps.map(({ by, operation, because, changed }) => ({ by, operation, because, changed })))
console.log(await audit({ live, signals, metrics: numbers }))
```

<!-- prints: proof.ts -->
```js
[
  {
    by: 'ada',
    operation: 'task.plan',
    because: null,
    changed: { title: 'Add search', budget: 500, spent: 0 }
  },
  {
    by: 'ada',
    operation: 'task.spend',
    because: 'run.open',
    changed: { spent: 200 }
  }
]
[]
```

`audit` counts attempts, wide events, spans, metrics and saved history separately, then compares them. The empty list at the end means they agree. Put it at the end of your tests, and lost telemetry fails the build.

## What holds it together

| Folder | Its job |
|---|---|
| [`src/modules/language`](../src/modules/language) | The words you write a plan with, and their types |
| [`src/modules/plan`](../src/modules/plan) | Joins a plan up, finds problems and gaps, reads it back |
| [`src/modules/run`](../src/modules/run) | Carries the plan out. `perform.ts` is the one place a move is made |
| [`src/modules/stores`](../src/modules/stores) | Memory and SQLite |
| [`src/modules/cloudflare`](../src/modules/cloudflare) | The plan inside a Durable Object, and its alarm |
| [`src/modules/convex`](../src/modules/convex) | Tables and functions for Convex |
| [`src/modules/reach`](../src/modules/reach) | The ways in: HTTP, the SDK, the command line, agents |
| [`src/modules/signals`](../src/modules/signals) | Telemetry, and the audit |

Nothing is generated. All of these read the same plan while the app runs.
