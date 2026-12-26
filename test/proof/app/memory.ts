import { memory, type MemoryTx } from "typebound/testing"
import { carrier, carriersFor } from "typebound/durable"
import { desk, print } from "./desk.ts"
import { exercise } from "./suite.ts"

const books = { entries: Array<string>() }
const ledger = memory(books)
const counter = desk<MemoryTx<typeof books>>(async (tx, kind) => {
  tx.data.entries.push(kind)
})
const prints = new Set<string>()
const deliver = carriersFor(counter.modules, [
  carrier(print, async (_, { id, payload, attempt }) => {
    prints.add(id + ":" + payload.book)
    return attempt === 1 ? "retry" : "done"
  }),
])
await exercise({
  submit: (call) =>
    ledger.transaction((tx) =>
      counter.submit(tx, call, {
        history: ledger.ports.history,
        async enqueue(tx, job) {
          await ledger.ports.enqueue(tx, job)
          if (call.fault === "schedule") throw Error("stop at schedule")
        },
      }),
    ),
  async inspect() {
    const { data, history, jobs } = ledger.snapshot()
    return {
      entries: data.entries,
      receipts: history.filter((x) => x.kind === "done").length,
      jobs: jobs.filter((x) => x.state === "sending" || x.state === "waiting").map((x) => x.id),
      prints: prints.size,
    }
  },
  claim: (id, now) => ledger.claim(id, now),
  end: (id, attempt, sent, now) => ledger.end(id, attempt, sent, now),
  carry: async (id, now) => {
    await ledger.carry(id, now, deliver)
  },
  state: async (id) => ledger.snapshot().jobs.find((x) => x.id === id) ?? null,
})
console.log("Shared suite passed in memory.")
