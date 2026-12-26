import {
  claimDelivery,
  finishDelivery,
  retryPolicy,
  type DeliveryState,
  type RetryPolicy,
  type Carriers,
  hashTerms,
} from "./durable/index.js"
import { timestamp } from "./durable/delivery.js"
import type { Awaitable } from "./effects.js"
import type { Entry, Ports } from "./host.js"
import { TypeboundError } from "./schema.js"

export type MemoryTx<S> = { data: S }
type Job = DeliveryState & { id: string; kind: string; payload?: unknown }
type Line = Entry & { person: string; request: string }
type State<S> = { data: S; history: Line[]; jobs: Job[] }

/** A serial, copy-on-commit reference for contract tests with structured-cloneable data. */
export function memory<S>(initial: S, options?: RetryPolicy) {
  const policy = options && retryPolicy(options)
  type Tx = MemoryTx<S>
  let state: State<S> = { data: structuredClone(initial), history: [], jobs: [] }
  let ready = Promise.resolve()
  const live = new WeakMap<Tx, State<S>>()
  function read(tx: Tx) {
    const draft = live.get(tx)
    if (!draft) throw new TypeboundError("request", "Expected an active transaction from this store")
    return draft
  }
  function transaction<T>(fn: (tx: Tx) => Awaitable<T>): Promise<T> {
    const work = ready.then(async () => {
      const draft = structuredClone(state)
      const tx = { data: draft.data }
      live.set(tx, draft)
      try {
        const result = await fn(tx)
        draft.data = tx.data
        state = structuredClone(draft)
        return result
      } finally {
        live.delete(tx)
      }
    })
    ready = work.then(
      () => {},
      () => {},
    )
    return work
  }
  type Host = Required<Pick<Ports<Tx, Tx>, "history" | "enqueue">>
  function find(tx: Tx, id: { person: string; request: string }) {
    return read(tx).history.find((row) => row.person === id.person && row.request === id.request)
  }
  const ports: Host = {
    history: {
      terms: hashTerms,
      find: (tx, id) => structuredClone(find(tx, id) ?? null),
      add(tx, line) {
        if (find(tx, line)) throw new TypeboundError("receipt", "Duplicate receipt")
        read(tx).history.push(structuredClone(line))
      },
    },
    enqueue(tx, { name, payload, now }) {
      const jobs = read(tx).jobs
      jobs.push({
        id: String(jobs.length + 1),
        kind: name,
        payload: structuredClone(payload),
        tries: 0,
        state: "waiting",
        createdAt: timestamp(now),
        at: now,
        ...(policy && { policy }),
      })
    },
  }
  function claim(id: string, now: number, force = false) {
    return transaction((tx) => {
      const row = read(tx).jobs.find((job) => job.id === id)
      if (!row) return null
      const next = claimDelivery(row, now, force)
      if (!next) return null
      Object.assign(row, next)
      if (next.state === "gaveUp") {
        delete row.payload
        return null
      }
      return { kind: row.kind, payload: row.payload, attempt: next.tries }
    })
  }
  function end(id: string, attempt: number, sent: boolean, now: number) {
    return transaction((tx) => {
      const row = read(tx).jobs.find((job) => job.id === id)
      if (!row) return null
      const result = finishDelivery(row, attempt, sent, now)
      if (!result) return null
      Object.assign(row, { state: result.state })
      if (result.state === "waiting") Object.assign(row, { at: now + result.waitMs })
      else delete row.payload
      return result
    })
  }
  async function carry(id: string, now: number, handlers: Carriers<undefined>) {
    const job = await claim(id, now)
    if (!job) return null
    const outcome = await handlers.deliver(undefined, job.kind, { id, attempt: job.attempt, payload: job.payload })
    return end(id, job.attempt, outcome === "done", now)
  }
  return Object.freeze({ transaction, ports, claim, end, carry, snapshot: () => structuredClone(state) })
}
