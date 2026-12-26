# Connect a transactional store

A [module](../README.md#4-assemble-the-app-and-try-both-outcomes) declares rules. The host owns identity, policy, the clock, storage and delivery. It supplies one transaction handle per action. See [Ports](reference.md#ports) for the signatures.

Composition checks that `who` and `now` are functions. It checks optional ports when supplied and requires all three history methods together. Objects and class instances both work. Typebound keeps the installed methods bound to their original receiver. You can update data in the store while the installed behavior stays fixed. Recompose the app to switch stores.

## Add history

For each action, pass the same request ID on a retry. Provide all three methods on the history port.

1. `terms(scope, name, input)` returns a stable fingerprint covering the entire intent. Canonicalize inputs and use an appropriate digest or a keyed fingerprint for sensitive values. Never put raw secrets into this field.
2. `find(db, { person, request })` returns the committed [entry](reference.md#entry) or null. Use a unique lookup scoped by both fields. Public actions use an empty person so retries survive a change in sign-in state. Use high-entropy, globally unique request IDs.
3. `add(tx, entry)` stores the entry using the same transaction as the domain writes. Ensure concurrent requests cannot both commit. A failed action must roll back every step.

An app with history requires a nonempty request ID. An app without history rejects request IDs to avoid promising deduplication. It still validates the receipt and shapes the result.

## Separate receipts and responses

The [saved write](reference.md#save) produces a record validated against the receipt schema. Keep it small. If a session can expire, persist its ID and load the live value in `result(db, { receipt, input, actor, now })`. A retry resolves identity and looks up history **before** the current policy check. Treat the receipt as a permanent disclosure to anyone allowed to replay the request. Check present access to sensitive values inside the result function. The `file` callback can select a new history scope from a generated ID. The original scope remains part of the intent.

A refusal usually leaves no trace. To count a failed attempt, add a third callback to its tuple returning declared writes. Typebound records a refusal only if at least one such step ran. Keep refusal details safe to store.

## Schedule work

A [job](reference.md#job) hands its validated payload, name and operation timestamp to `enqueue(tx, job)`. Write a durable queue record with that transaction. Run external operations after commit. The [Durable adapter](durable.md) provides retries, expiry and payload cleanup. Deduplicate provider calls by job ID. A Map or an array provides no transaction guarantees.

## Inspect a run

1. Validate the input and resolve the caller. Check a supplied request ID against history.
2. Check access. Capture one timestamp for the operation and load any grants.
3. Load the read result once. Evaluate ordered refusal predicates, then prepare and validate the effect list.
4. Visit events in step order. For each event, evaluate guards in module and declaration order. The first blocker wins.
5. Execute the action's writes and queue entries in order. Decode the saved result. Apply each reaction in module and declaration order.
6. Store the receipt. Project the live result. Let the enclosing transaction commit.

The host must keep reads and planning functions free of side effects. Typebound does not sandbox arbitrary application code. Readonly contexts and separate write handles help enforce that separation.

## Test one rule in isolation

The optional trusted `testing` configuration supports `afterStep(request)` for rollback tests and `omit` for mutation testing. An omission can name `who`, `may`, or an exact `operation:reason`. This setting deliberately removes safeguards in a test app. Never derive it from request input or enable it in production.

## Reproduce a lost reply

Save the following program as `retry.ts` and run `node retry.ts`. A library assigns a pickup counter to a reservation. Only its ID belongs in history. When the customer retries after a lost reply, the counter has changed. The library should show its new location without making a second reservation.

```ts
import { fields, save, typebound, type Entry } from "typebound"

type Store = {
  counter: string
  reservations: number
  history: Map<string, Entry>
}
const { action, write, compose } = typebound<Store>()
const reserve = write("desk.reserve", (store, book: string) => {
  store.reservations++
  return { reservation: book + "-" + store.reservations }
})
const pickup = action({
  name: "desk.pickup",
  needs: "yourself",
  input: fields({ book: "string" }),
  reads: () => null,
  refuse: [],
  effects: [reserve],
  change: ({ input }) => [save(reserve(input.book))],
  receipt: fields({ reservation: "string" }),
  result: (store, { receipt }) => ({ ...receipt, counter: store.counter }),
})

const app = compose({
  modules: [{ name: "desk", actions: [pickup] }],
  ports: {
    who: () => "mira",
    now: () => 100,
    history: {
      terms: (scope, action, input) => JSON.stringify([scope, action, input.book]),
      find: (db, key) => db.history.get(JSON.stringify([key.person, key.request])) ?? null,
      add: (tx, entry) => {
        tx.history.set(JSON.stringify([entry.person, entry.request]), entry)
      },
    },
  },
})

const store: Store = { counter: "East", reservations: 0, history: new Map() }
const ask = (book: string) => app.run(pickup, store, { request: "same", input: { book } })
console.log(await ask("b2"))
store.counter = "West"
console.log(await ask("b2"))
console.log(await ask("b3"))
console.log(store.reservations)
```

The output shows the same reservation twice, one rejection for changed terms and one stored reservation.

```text
{ kind: 'done', reservation: 'b2-1', counter: 'East' }
{ kind: 'already', reservation: 'b2-1', counter: 'West' }
{ kind: 'otherTerms' }
1
```

This demo uses public catalogue IDs, one caller and sequential calls. The stringified tuple makes the full intent visible. For a real service use the transaction and fingerprint requirements in [Add history](#add-history).

## Observe without changing an answer

Start with the [runnable retry](../README.md#inspect-a-retry). In a host, replace the memory recorder with a function receiving a single [observation](reference.md#observation). Register it on the application and on the [worker](durable.md#try-it-locally). With no observer, the runtime skips record construction, timing and correlation.

1. **Choose the boundary.** Capture in a bounded, local buffer. Drain that buffer outside the transaction. Keep it independent of business tables and return values. Prefer synchronous, constant-time insertion. Typebound isolates a throwing sink, consumes rejected promises and limits pending asynchronous callbacks to 16 per sink. A stuck synchronous callback still occupies the JavaScript thread. Monitor [drops and failures](reference.md#observerstats).
2. **Join attempts safely.** A trusted host can pass `correlate(context)` beside `observe`. Supply opaque trace, intent and execution handles. Only lowercase hexadecimal strings of length 32 are accepted. Scope labels to one application and tenant. Allocate a fresh execution label for each attempt. Keep the intent label on transport retries and use the trace label to group related intents. The `correlate` and `timer` callbacks are synchronous. Never forward tokens, addresses, raw request IDs, amounts or agent prompts. A handle carries no authority. Each sink assigns a local sequence at entry, so completions may arrive out of order.
3. **Respect host time.** A monotonic `timer` can measure elapsed milliseconds. Omit it in deterministic code. Business time still comes from `ports.now`. An absent timer leaves duration out of the observation.
4. **Read the stage and outcome together.** `already` means a saved success was replayed. A counted refusal replays as `refused` with `source: "replay"`. A skipped policy means the permission port was never consulted. On views, `missing` means the read returned null. The runtime privately distinguishes a denied or signed-out read. The public view still returns null in all three cases.
5. **Check durability separately.** The runtime reports execution. An outer transaction can roll back, retry or lose the response. Count actual committed work from authoritative data. A crash can lose telemetry. The observer has no recovery responsibilities.

## Offer one tool to an agent

The [library desk](../README.md#give-an-agent-one-tool) passes only a function for one selected operation. Keep the complete inventory on the server. A private catalogue can include maintenance actions and details the caller should never see.

Resolve the agent's own identity, tenant and current access in the host. Validate tool arguments with the action's input parser, assign the request ID outside the model and use the same action as the application. Check authorization at the operation and again before disclosing a live result. If an action needs human approval, store the proposed terms and require a separate authorized decision on those exact terms. Never authorize a write from a previous diagnostic record.
