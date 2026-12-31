# A software factory

A manager agent runs a board. It plans changes, creates the agents that build and review them, and hears back about everything. You approve what reaches `main`.

```console
$ bun install --frozen-lockfile
$ bun run example
```

It works on a small repository with a real bug: splitting a bill loses cents. No key is needed, because the agents follow [a script](src/script.ts). Everything else is real: the commits, the tests, the review and the push.

## Watch it work

Every line is one move. `todo → building` is where a change was, and where it is now.

```text
owner     board.open             new → open
manager   agent.define           new → ready
manager   agent.define           new → ready
manager   change.plan            new → todo
manager   change.assign          todo → building
builder   change.block           building → blocked
manager   change.replan          blocked → todo
manager   change.assign          todo → building
builder   change.handBack        building → checking
system    change.checks          checking → review
manager   change.askReview       review → reviewing
reviewer  change.endorse         reviewing → yours
```

The builder runs the tests itself and fixes what they find. Here nothing it tried could work, because the plan was wrong, so it handed the change back and said why. The manager read that and wrote a better plan. Now it needs you. In another terminal:

```console
$ node examples/factory/src/you.ts change forYou
$ node examples/factory/src/you.ts change approve <id>
```

Then look at what landed: `git -C examples/factory/.state/demo/bills.git show main`.

**Pull the plug.** Delete `examples/factory/.state`, start again, and kill it with `kill -9` while the builder works. Start it once more. After about a minute the builder picks up its own conversation and carries on.

## The plan

Five things, one file each.

| Thing | What it is |
| --- | --- |
| [board](src/things/board.ts) | A goal, its manager, and your settings |
| [agent](src/things/agent.ts) | An agent the manager created: instructions and tools |
| [change](src/things/change.ts) | One change, from plan to `main` |
| [message](src/things/message.ts) | One thing the manager has to deal with |
| [alert](src/things/alert.ts) | One thing you may want to hear about |

### A change

```mermaid
stateDiagram-v2
  [*] --> todo: plan
  todo --> building: assign
  building --> checking: handBack
  building --> blocked: block, or it goes quiet
  checking --> review: the checks pass
  checking --> blocked: they fail
  blocked --> todo: replan
  blocked --> building: assign
  review --> reviewing: askReview
  reviewing --> yours: endorse
  reviewing --> building: sendBack
  yours --> merging: approve
  yours --> building: sendBack
  merging --> merged
  merging --> blocked: main moved on
```

`checking` has one way towards `main`, and only the checks can take it. No role has a tool that skips them, so there's nothing to tell an agent not to do.

### Everything comes back to the manager

[app.ts](src/app.ts) joins the things together:

```ts
    on(BoardOpened, begin),
    on(BoardConfigured, configured),
    on(ChangeBlocked, blocked),
    on(ChecksPassed, passed),
    on(ReviewStopped, unreviewed),
    on(ChangeMerged, merged),
```

Each of these saves a `message`, in the same save as the event itself. If the process dies a moment later, the message is still there. Waking the manager is an outside call:

```ts
export const wakeManager = outside(Message, {
  does: "Wake the manager, and wait until it stops.",
  after: MessageArrived,
  sends: ["board", "change", "note"],
  within: minutes(1),
  ifUnsure: "send again",
  worked: handled,
  refused: miss,
  noAnswer: miss,
})
```

A message that isn't dealt with in ten minutes is `missed`, and you're told.

### Your settings

They belong to the board, so each project can differ: `tellMe` is what you hear about, and `limit` is how many times the board may start a builder or a reviewer.

## What comes for free

- **The agents' tools.** `tools(factory, me)` gives each agent what its role may do, and nothing else.
- **Your command line.** [you.ts](src/you.ts) is a few lines. Run it alone to see every command.
- **The HTTP API and SDK**, with every error typed.
- **Memory.** States, deadlines, retries and the full history are in one SQLite file.

## What was left to write

`typebound gaps` listed seven pieces, and [work.ts](src/work/work.ts) fills them. It is typed as `WorkFor<typeof factory>`, so leaving one out doesn't compile.

| Gap | What it does |
| --- | --- |
| `message.wakeManager` | Gives the manager the message, and its tools |
| `change.wakeBuilder` | Prepares a folder with the newest `main` and wakes the builder |
| `change.wakeReviewer` | The same for a reviewer, who can't write |
| `change.checks` | Runs your checks on the commit |
| `change.merge` | Pushes it, only if it was checked on the newest `main` |
| `alert.tellOwner` | Tells you, if your settings ask for it |
| `board.count` | Adds one |

[conversations.ts](src/work/conversations.ts) is all there is of Pi Durable. Swap that file to use another agent.

## Use it on your own repository

```console
$ export FACTORY_REPO=git@github.com:you/yours.git
$ export FACTORY_CHECKS="npm ci && npm test"
$ export FACTORY_MODEL=<provider>/<model>
$ bun run example
$ node examples/factory/src/you.ts board open --help
```

The provider is `anthropic` or `openai`, and it reads its usual key. The model sees your code and costs money. An approved change is pushed to `FACTORY_BRANCH`, which is `main` unless you say otherwise.

Before you do, know what this example doesn't protect you from:

- **It isn't a sandbox.** Agents can only read and write in their own folder, and the checks don't get your environment variables. But they run code an agent wrote, as you, on your machine, so it could read your files. Run it in a container.
- **A builder can edit the tests.** The checks always run, but on the commit's own tests. The reviewer and you see the whole change before it lands.
- **One process.** Two copies on the same folder would argue over the conversations.

## How it is tested

[factory.test.ts](src/factory.test.ts) runs the day above with real git and real checks. It also proves that nobody can skip the checks, that a commit checked on an older `main` doesn't land, that the limit holds, and that opening it again does nothing twice. A real model isn't tested.
