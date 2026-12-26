# Retry a loan and deliver one reminder

Start with [a working checkout](../README.md#learn). The desk has submitted a loan, but the connection dropped before the reply arrived. Reuse the request ID. The receipt records the loan number and the job waits for a worker. A second request ID would mean a second loan.

## Try it locally

Save this as `durable.ts` and run `node durable.ts` with the [package installed](../README.md#quick-start). The transactional reference runs without Convex.

```ts
import { fields, job, save, typebound } from "typebound"
import { carrier, carriersFor } from "typebound/durable"
import { memory, memoryObserver, type MemoryTx } from "typebound/testing"

type Desk = { loans: number }
const tape = memoryObserver()
const desk = memory<Desk>({ loans: 0 })
const { action, compose, write } = typebound<MemoryTx<Desk>>()
const reminder = job("loans.reminder", fields({ title: "string" }))
const record = write("loans.record", (tx, _input: {}) => ({ number: ++tx.data.loans }))
const borrow = action({
  name: "loans.borrow",
  needs: "yourself",
  input: fields({ title: "string" }),
  reads: () => null,
  refuse: [],
  effects: [record, reminder],
  change: ({ input }) => [save(record({})), reminder.enqueue(input)],
  receipt: fields({ number: "number" }),
})
const app = compose({
  observe: tape.observe,
  modules: [{ name: "loans", actions: [borrow] }],
  ports: { who: () => "reader", now: () => 100, ...desk.ports },
})

const sent = new Map<string, string>()
const handlers = carriersFor(app.modules, [
  carrier(reminder, (_ctx, { id, payload, attempt }) => {
    if (!sent.has(id)) sent.set(id, payload.title)
    return attempt === 1 ? "retry" : "done"
  }),
])
const submit = (title: string) => desk.transaction(tx =>
  app.run(borrow, tx, { request: "loan-1", input: { title } }),
)
await submit("Treasure Island") // The reply is lost.
console.log((await submit("Treasure Island")).kind)
console.log((await submit("Persuasion")).kind)
const { data, jobs } = desk.snapshot()
console.log(data.loans, jobs.length)
const [pending] = jobs
if (!pending) throw Error("Missing reminder")
await desk.carry(pending.id, 100, handlers, tape)
await desk.carry(pending.id, 1100, handlers, tape)
console.log(sent.size, desk.snapshot().jobs[0]?.state)
const [first] = tape.snapshot().records
if (first?.kind !== "action") throw Error("Missing action")
const alias = first.links[0]?.job
for (const row of tape.snapshot().records) {
  if (row.kind !== "delivery") continue
  if (!alias || row.job !== alias) throw Error("Broken job link")
  console.log(row.name, row.attempt, row.outcome, row.waitMs)
}
```

```text
already
otherTerms
1 1
1 sent
loans.reminder 1 waiting 1000
loans.reminder 2 sent null
```

The first attempt simulates a lost acknowledgement after the provider accepted the reminder. The second uses the same job ID. The provider deduplicates it. A worker can run more than once. Keep provider deduplication keys for the entire retry horizon including any in-flight attempts and manual redelivery.

The worker accepts the same [diagnostics](reference.md#diagnostics) as the application. Supply your recorder in process, or a sink in each worker process. The adapter derives the same diagnostic alias from its generated ID when scheduling and delivering. A real provider still receives the original ID. Old jobs need no changes. They may have no matching enqueue record. Scope the alias to its originating store and tenant. It is a short diagnostic fingerprint, so collisions are possible. Never use it to prove ownership or count unique deliveries. A custom queue that supplies no alias leaves the link null.

A `wake` record means the timer fired without a carrier attempt. A `delivery` record separates carrier acceptance, the report that updates the stored job, and any retry schedule. If a report fails after the provider accepts, the provider may see a retry with the same key.

## What commits together

Use one host transaction for the business write, receipt and queued job. Throw to abort the transaction, including when scheduling fails. Run providers only after commit. The reference serializes transactions and clones state. It loses its data on process exit. Use the [Convex adapter](convex.md) for persistent storage.

A request is identified by person and request ID. Use unique IDs for anonymous operations, which share the empty owner. The fingerprint covers effective scope, operation and parsed input. A changed request returns `otherTerms`. A counted refusal records its declared writes and refusal together. An ordinary refusal records neither. Retain receipts as long as callers can retry. Deleting a receipt can permit a repeat write. Job expiry never deletes a receipt.

Keep receipts free of confidential values. Replay finds the receipt before checking the current policy. Use the operation's result function to check current access before returning live data. A receipt proves a past write and grants no present access.

## Recovery

Bind a carrier to each action and reaction job. Its payload type and runtime parser come from the job declaration. Keep old handlers for pending work when changing a job name or version. An incompatible change needs an explicit reader for the old format or a new versioned name. A missing carrier is a configuration error. An invalid payload raises a schema error before the provider runs. Monitor worker failures and repair the handler before expiry.

Return `retry` for a temporary failure. The default delay starts at one second and doubles up to five minutes. A crash leaves a 60-second lease. A sweep can reclaim a due job. A stale report cannot finish a newer attempt. New attempts stop at 24 hours. A current attempt may still report success. Terminal transitions remove the payload.
