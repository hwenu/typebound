# Typebound

Declare a business operation once. TypeScript checks the inputs, permissions, effects and possible refusals. Typebound checks the assembled modules and runs each operation in the same order.

Imagine two desks in a library. Loans knows whether a book is available. Reservations knows who has a hold on it. A checkout must satisfy both desks before anyone changes the catalogue. You can add Reservations without editing Loans.

[Quick start](#quick-start) · [Build a checkout](#learn) · [Handle errors](#handle-errors) · [Durable](docs/durable.md) · [Agent tool](#give-an-agent-one-tool) · [Inspect a retry](#inspect-a-retry) · [Convex](#use-convex) · [Reference](docs/reference.md)

## Quick start

Use Node 24 or later and a TypeScript project with strict mode and ESM. The core has no runtime dependencies. Download the [package from the release](https://github.com/hwenu/typebound/releases/tag/v0.3.0) and install the file in your project.

```sh
npm install ./typebound-0.3.0.tgz
```

You can also make the same archive from a clone with `npm ci && npm pack`.

Save this as `hello.ts` and run `node hello.ts`.

```ts
import { fields, typebound } from "typebound"

const { view, compose } = typebound<ReadonlyMap<string, string>>()
const title = view({
  name: "books.title",
  needs: "anyone",
  input: fields({ id: "string" }),
  show: (books, { input }) => books.get(input.id) ?? null,
})
const app = compose({
  modules: [{ name: "books", views: [title] }],
  ports: { who: () => null, now: () => Date.now() },
})

const books = new Map([["b1", "The Wind in the Willows"]])
console.log(await app.look(title, books, { input: { id: "b1" } }))
```

The program prints `The Wind in the Willows`. The [view](#read-without-writing) takes a string ID and returns a title or null.

## Learn

Start a fresh file called `checkout.ts`. Paste the next four blocks into it in order. Each step adds a rule you can observe. The examples use a Map and a Set so you can see exactly what changed.

### 1. Describe what the two desks share

A [permission](docs/reference.md#permission) names a decision. The host supplies the policy. An [event](docs/reference.md#event) names a fact that other modules can respond to in the same transaction. A [job](docs/reference.md#job) describes work for a queue. [Fields](docs/reference.md#fields) check the exact shape of a flat object and infer its TypeScript type.

```ts
import { event, fields, job, permission, save, typebound } from "typebound"

type Desk = {
  available: Set<string>
  holds: Map<string, string>
  letters: string[]
}

const { action, write, guard, when, compose } = typebound<Desk>()
const borrow = permission("loans.borrow")
const book = fields({ id: "string" })
const borrowed = event("loans.borrowed", book)
const reminder = job("mail.reminder", fields({ id: "string", reader: "string" }))
```

Each desk imports the same event object. A handler receives a checked payload. Passing a number for the book ID is a type error. A second event with the same spelling is a different declaration and fails composition.

### 2. Declare the checkout

A **write** describes a change to storage. Calling it prepares a step. Only the runtime executes that step. An **action** declares which steps are possible, what it reads first, and when to refuse.

```ts
const lend = write("copies.lend", (desk, id: string) => {
  desk.available.delete(id)
  return { id }
})

const checkout = action({
  name: "loans.checkout",
  input: book,
  needs: borrow,
  reads: (desk, { input }) => desk.available.has(input.id),
  refuse: [["unavailable", ({ facts }) => !facts]],
  effects: [lend, borrowed, reminder],
  change: ({ input, actor }) => [
    save(lend(input.id)),
    borrowed.emit(input),
    reminder.enqueue({ id: input.id, reader: actor.person }),
  ],
  receipt: book,
})
```

Read the declaration from top to bottom. The host must grant `loans.borrow`. The availability check supplies `facts`. An unavailable copy returns a typed refusal. The three possible effects are visible even when a particular call schedules fewer of them.

[Save](docs/reference.md#save) selects the write whose result becomes the receipt. The receipt schema checks that result. Other writes never contribute fields. Use `receipt: fields({})` and omit the saved write for operations that return no data.

### 3. Add a second module

Reservations can block a checkout or clear a hold after a successful loan. The **guard** below returns true to block. The **reaction** runs only after the action's own writes succeed. Both use the event from step 1.

```ts
const held = guard(borrowed, "reserved", (desk, { payload, actor }) => {
  const owner = desk.holds.get(payload.id)
  return owner !== undefined && owner !== actor.person
})

const clear = write("holds.clear", (desk, id: string) => desk.holds.delete(id))
const release = when(borrowed, {
  effects: [clear],
  change: ({ payload }) => [clear(payload.id)],
})
```

The guard runs before the first write even though the event appears after the loan in the change list. A reaction can write or enqueue work. It cannot trigger a second wave of events.

### 4. Assemble the app and try both outcomes

A **module** groups operations and rules. **Composition** checks the modules together. **Ports** connect them to identity, time, policy and persistence. This example stores reminders in an array so you can inspect the queue.

```ts
const app = compose({
  permissions: [borrow],
  modules: [
    { name: "loans", actions: [checkout] },
    { name: "reservations", guards: [held], reactions: [release] },
  ],
  ports: {
    who: () => "mira",
    now: () => Date.now(),
    may: (_, { needs }) => needs === borrow.name ? { kind: "yes" } : { kind: "no", ask: [] },
    enqueue: (desk, { name, payload }) => {
      const { reader, id } = reminder.payload.parse(payload)
      desk.letters.push(`${name} for ${reader} about ${id}`)
    },
  },
})

const desk: Desk = {
  available: new Set(["b1", "b2"]),
  holds: new Map([["b1", "jo"], ["b2", "mira"]]),
  letters: [],
}

console.log(await app.run(checkout, desk, { input: { id: "b1" } }))
console.log(await app.run(checkout, desk, { input: { id: "b2" } }))
console.log(desk.letters)
```

Run `node checkout.ts`. Jo keeps the first book on hold. Mira gets the second book and one reminder.

```text
{ kind: 'refused', because: 'reserved' }
{ kind: 'done', id: 'b2' }
[ 'mail.reminder for mira about b2' ]
```

Inspect `app.describe()` to see each operation's declared permissions, effects, guard reasons and reactions before running it. The public `app.modules` list is a frozen snapshot of the installed modules. Editing a source list later leaves the running app and this inventory unchanged. The inventory describes possible steps. It cannot inspect arbitrary code inside a storage function.

### Read without writing

A view declares a name, input, permission and a read function called `show`. It returns null for unavailable or hidden data. Use `may: [checkout]` on an object or list of objects to add the policy's answer for each row. A hint helps draw a button. Typebound selects the declared input fields from the view input and each row, with the row taking precedence. Include the fields a scoped action needs. Running the action checks the permission again.

Use [`typebound`](docs/reference.md#typebound) with two type arguments to give reads a smaller interface than writes. For example, `typebound<ReadonlyMap<string, string>, Map<string, string>>()` prevents a view from calling `set`.

### Decide who can act

Use `"anyone"` for public access and `"yourself"` for a signed-in caller. Register named permissions at composition and implement `may` on the host. The four built-in names are reserved. Choose a name such as `loans.borrow` for a policy decision. A scoped action can select a resource with `scope: ({ input }) => input.id`. A protected operation receives the caller and the enclosing scope from the host. Keep `"system"` actions on an internal entry point.

### Handle errors

| Situation | What the caller sees | What to do |
| --- | --- | --- |
| A business rule blocks a change | `refused` with a declared `because` | Handle that reason in the UI |
| The caller needs to sign in | `signedOut` | Start sign-in |
| Policy says no | `denied` with `needs` and `ask` | Explain the missing permission |
| A request ID has different terms | `otherTerms` | Give the new intent a new ID |
| A declaration or payload is inconsistent | [`TypeboundError`](docs/reference.md#typebounderror) with a stable code | Fix the declaration or reject the invalid data |
| Storage throws | The original exception | Let the transaction roll back |

Refusals are checked in order. The first one wins. A third function in a refusal tuple can prepare writes to count an attempt. All other refusals leave storage untouched. The application derives a union of refusal names from the action and the guards attached to its events.

Try adding the following to `checkout.ts`. Delete either message and TypeScript will tell you which reason needs handling. The reservation module contributes `reserved` without changing the checkout declaration.

```ts
import type { Reasons } from "typebound"

type Why = Reasons<typeof checkout, typeof app.modules>
const message: Record<Why, string> = {
  unavailable: "Choose a different copy.",
  reserved: "This copy is on hold for another reader.",
}
const again = await app.run(checkout, desk, { input: { id: "b2" } })
if (again.kind === "refused") console.log(message[again.because])
```

The previous checkout removed b2, so this prints `Choose a different copy.`

### Retry a request

Pass a stable `request` with each call when the host provides history. The host looks up the caller and request ID in the same transaction as the writes. Typebound compares the operation, scope and input fingerprint. Identical requests return `already` with the saved receipt. A counted refusal replays its original reason. Ordinary refusals leave the ID available.

Store only data safe to replay. Use `result` to read fresh data from a validated receipt on first execution and replay. The host owns any access check for that fresh data. The queue and history must participate in the same transaction as the changes. The in-memory tutorial has neither durability nor rollback. Run the [lost reply tutorial](docs/host.md#reproduce-a-lost-reply) to see the same reservation returned with an updated pickup location.

### Keep state transitions explicit

Use [`machine`](docs/reference.md#machine) to name the allowed next states when a record has a lifecycle. It checks the graph at construction. A transition is a decision. Persist the resulting state with a declared write.

Save this example as `lifecycle.ts` and run `node lifecycle.ts`. The first transition is allowed. The second would skip checkout and is illegal.

```ts
import { machine } from "typebound"

const copy = machine({
  name: "copy",
  initial: "available",
  states: { available: ["loaned"], loaned: ["available", "lost"], lost: [] },
})
console.log(copy.transition("available", "loaned").kind)
console.log(copy.transition("available", "lost").kind)
```

## Make retries durable

[Run a complete loan and reminder](docs/durable.md) with a lost reply and a lost delivery acknowledgement. The `typebound/durable` entry point provides typed carriers, request fingerprints and delivery rules. Try them in a transactional memory store from `typebound/testing`. Both entry points work without Convex.

## Give an agent one tool

An agent may reserve five books per shift. Further requests go to a librarian for review. What happens when six arrive together and the agent loses a reply?

Save this as `agent.ts` and run `node agent.ts` after the [quick start](#quick-start). One [memory store](docs/reference.md#memory) represents a single shift. The host supplies a simulated identity, branch and request ID. The agent supplies only the book ID. Keep the store in the host and pass just the object returned by `toolsFor` to the agent.

```ts
import { fields, permission, save, typebound } from "typebound"
import { memory, type MemoryTx } from "typebound/testing"

type Shift = { active: boolean; reserved: string[]; pending: string[] }
const { action, write, compose } = typebound<MemoryTx<Shift>>()
const borrow = permission("desk.borrow")
const reserve = write("desk.reserve", (tx, id: string) => {
  tx.data.reserved.push(id)
  return { review: false }
})
const ask = write("desk.ask", (tx, id: string) => {
  tx.data.pending.push(id)
  return { review: true }
})
const order = action({
  name: "desk.request",
  needs: borrow,
  input: fields({ id: "string" }),
  reads: (tx) => tx.data.reserved.length,
  refuse: [],
  effects: [reserve, ask],
  change: ({ facts, input }) => [save(facts < 5 ? reserve(input.id) : ask(input.id))],
  receipt: fields({ review: "boolean" }),
})

export function openDesk() {
  const desk = memory<Shift>({ active: true, reserved: [], pending: [] })
  const app = compose({
    modules: [{ name: "desk", actions: [order] }],
    permissions: [borrow],
    ports: {
      ...desk.ports,
      now: () => 100,
      who: (tx) => tx.data.active ? "desk-agent" : null,
      may: (_, { person, scope, needs }) =>
        person === "desk-agent" && scope === "east" && needs === borrow.name
          ? { kind: "yes" } : { kind: "no", ask: [] },
    },
  })

  function toolsFor(request: string) {
    return {
      requestBook: (raw: unknown) => desk.transaction((tx) =>
        app.run(order, tx, { scope: "east", request, input: order.input.parse(raw) }),
      ),
    }
  }
  return { desk, toolsFor }
}

const { desk, toolsFor } = openDesk()
const calls = Array.from({ length: 6 }, (_, n) => toolsFor("order-" + n))
await Promise.all(calls.map((tools, n) => tools.requestBook({ id: "book-" + n })))
const retry = toolsFor("order-0")
console.log((await retry.requestBook({ id: "book-0" })).kind)
console.log((await retry.requestBook({ id: "another" })).kind)
const { data } = desk.snapshot()
console.log(data.reserved.length, data.pending.length)
await desk.transaction((tx) => { tx.data.active = false })
console.log((await retry.requestBook({ id: "book-0" })).kind)
```

```text
already
otherTerms
5 1
signedOut
```

Retrying the same intent spends no extra place. Changing the book under the same request ID yields `otherTerms`. After deactivation the host returns no identity, so the retry stops before receipt lookup. A successful action with `review: true` saved a request for a human. It reserved no book.

The host exposes just `requestBook`. Keep the [operation inventory](docs/reference.md#typebound) private. In a real app, resolve the caller from a live credential and bind each request ID to an intent across transport retries. [Recheck access](docs/host.md#separate-receipts-and-responses) before returning sensitive data on replay. The in-memory example serializes calls. Use the [Convex adapter](docs/convex.md) to exercise concurrent database transactions.

In a clone, `npm test` runs this example from the packed library for 100 shifts. It checks the stored decisions, retries both outcomes, rejects extra arguments and tests deactivation.

## Inspect a retry

A reader asks for a book. The reservation succeeds, but the reply gets lost. Can you prove the retry left the shelf alone? Save this as `inspect.ts` and run `node inspect.ts`.

```ts
import { fields, typebound } from "typebound"
import { coverage, memory, memoryObserver, type MemoryTx } from "typebound/testing"

const shelf = memory<string[]>([])
const tape = memoryObserver({ limit: 20 })
const { action, write, compose } = typebound<MemoryTx<string[]>>()
const hold = write("shelf.hold", (tx, title: string) => { tx.data.push(title) })
const reserve = action({
  name: "books.reserve",
  input: fields({ title: "string" }),
  needs: "anyone",
  reads: () => null,
  refuse: [],
  effects: [hold],
  change: ({ input }) => [hold(input.title)],
  receipt: fields({}),
})
const app = compose({
  modules: [{ name: "books", actions: [reserve] }],
  ports: { who: () => null, now: () => 10, ...shelf.ports },
  observe: tape.observe,
})

const send = (title: string) => shelf.transaction(tx =>
  app.run(reserve, tx, { request: "intent-1", input: { title } }),
)
await send("Persuasion")
await send("Persuasion")
for (const attempt of tape.snapshot().records) {
  if (attempt.kind === "action") console.log(attempt.outcome, attempt.history, attempt.steps.length)
}
const inventory = app.describe({ format: "manifest" })
const report = () => coverage(inventory, tape.snapshot())
console.log("Missing", report().operations[0]?.misses.join(", "))
await send("Peter Pan")
console.log(report().hit, "of", report().total)
console.log("On hold", shelf.snapshot().data.join(", "))
```

```text
done stored 1
already replay 0
Missing otherTerms
4 of 4
On hold Persuasion
```

The first request executed the declared write. The second reused its receipt. Sending a different book with the original request ID exercised the last missing answer. The shelf itself verifies the result. The report counts observed behaviours, so test the answers and durable state separately.

A **business event** lets another module react inside the transaction. A **receipt** lets the host recognize a retry. A **wide event** is one diagnostic record for an attempt. You opt in once with `observe`. The records exclude inputs, returned values and raw request IDs. A database retry can run the handler more than once, and a transaction can abort after a successful return.

Next, [follow the reminder through two delivery attempts](docs/durable.md#try-it-locally), [generate a catalogue and compare two versions](docs/reference.md#compare), or [wire a production observer](docs/host.md#observe-without-changing-an-answer).

## Use Convex

Install Convex alongside Typebound. Import the adapter from `typebound/convex`. It produces ordinary Convex query and mutation definitions. The database provides transactions. Your app supplies identity, policy and time. For persistent receipts and background jobs, [mount the Durable component](docs/convex.md#durable-operations).

Follow the [Convex quick start](docs/convex.md) to mount an action in a Convex app. The standalone entry point never imports Convex.

## Upgrading from 0.2

The original `describe()` summary, operation responses, request and job formats remain available. Leave `observe` out to disable capture. Opt into the [version 1 manifest](docs/reference.md#manifest) and the [testing reports](docs/reference.md#coverage) when you need them. The runner now rejects a step whose name disagrees with its declared token. Applications that construct steps with the public builders already supply consistent names.

## Develop

Run `npm ci`, then `npm test`. The suite compiles the examples and type-error cases, runs the tutorial, and checks the packed package from an empty consumer project. See the [reference](docs/reference.md) for public exports.

Run `npm run test:proof` after building to install the archive in a disposable app. The same orders run in memory and on local Convex. The test restarts the backend with outstanding work and checks recovery. The CLI can download a local backend on the first run.

Run `npm run test:stress` to replay ten deterministic workloads with recording disabled, enabled and failing. It also checks concurrent submissions in memory, worker timing, capture bounds and latency against the verified 0.2.0 archive. By default the script downloads that archive from GitHub before measurement. For an offline run set `TYPEBOUND_BASELINE` to a local copy of `typebound-0.2.0.tgz`. The script checks the same SHA-256 in both cases. Run `npm run test:proof` for the matching concurrent submissions on local Convex.
