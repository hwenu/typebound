import { strict as assert } from "node:assert"
import { fields, job, typebound, type Observer, observerStats } from "typebound"
import { carrier, carriersFor, claimDelivery, finishDelivery, retryPolicy } from "typebound/durable"
import { coverage, memory, memoryObserver, type MemoryTx } from "typebound/testing"

type Data = { placed: number; misses: number }
type Tx = MemoryTx<Data>
const { action, write, compose, view } = typebound<Tx>()
const label = fields({ sku: "string" })
const send = job("shipping.label", label)
const mark = write("stock.reserve", (tx) => {
  tx.data.placed++
})
const miss = write("stock.miss", (tx) => {
  tx.data.misses++
})
const order = action({
  name: "stock.place",
  needs: "membership",
  input: label,
  reads: () => null,
  refuse: [
    ["empty", ({ input }) => input.sku === "empty"],
    ["miss", ({ input }) => input.sku === "miss", () => [miss(null)]],
  ],
  effects: [mark, miss, send],
  change: ({ input }) => [mark(null), send.enqueue(input)],
  receipt: fields({}),
  result: (_, { input }) => {
    if (input.sku === "abort") throw Error("interrupted")
    return {}
  },
})
const status = view({ name: "stock.status", input: fields({}), needs: "membership", show: (tx) => tx.data.placed })
type Request = { person: string; request: string; scope: string; sku: string }
type Receipt = Request & { kind: "done" | "refused" }
type Item = { id: string; tries: number; state: "waiting" | "sent"; sku: string; at: number }
type Mode = "disabled" | "capture" | "failing"
const seeds = [41, 127, 389, 997, 2053, 3557, 4903, 6991, 8191, 9973]
function random(seed: number) {
  let state = seed
  return (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 4294967296) * limit)
  }
}

function fixture(observe?: Observer) {
  const db = memory<Data>({ placed: 0, misses: 0 })
  const host = { person: "reader", allowed: true, time: 0, clocks: 0 }
  const app = compose({
    modules: [{ name: "stock", actions: [order], views: [status] }],
    observe,
    ports: {
      ...db.ports,
      who: () => host.person || null,
      now: () => {
        host.clocks++
        return host.time
      },
      may: () => (host.allowed ? { kind: "yes" } : { kind: "no", ask: [] }),
    },
  })
  const accepted = new Map<string, string>()
  const registry = carriersFor(app.modules, [
    carrier(send, (_, { id, payload, attempt }) => {
      const original = accepted.get(id)
      if (original !== undefined) assert.equal(payload.sku, original)
      accepted.set(id, payload.sku)
      return attempt === 1 ? "retry" : "done"
    }),
  ])
  const place = (r: Request) =>
    db.transaction((tx) => app.run(order, tx, { request: r.request, scope: r.scope, input: { sku: r.sku } }))
  const look = (scope: string) => db.transaction((tx) => app.look(status, tx, { input: {}, scope }))
  const carry = (id: string) => db.carry(id, host.time, registry, { observe })
  return {
    place,
    look,
    carry,
    accepted,
    db,
    host,
    manifest: app.describe({ format: "manifest", carriers: registry }),
  }
}

// The model uses plain business terms and counters. It never reads observations, hashes
// or private queue code to decide what the next result should be.
function model() {
  const receipts: Receipt[] = []
  const queue: Item[] = []
  const accepted = new Map<string, string>()
  const data: Data = { placed: 0, misses: 0 }
  let clocks = 0
  function submit(r: Request, allowed: boolean, now: number) {
    if (!r.person) return "signedOut"
    const row = receipts.find((x) => x.request === r.request && x.person === r.person)
    if (row) {
      if (row.sku !== r.sku || row.scope !== r.scope) return "otherTerms"
      if (row.kind === "refused") return "miss"
      clocks++
      return "already"
    }
    if (!allowed) return "denied"
    clocks++
    if (r.sku === "empty" || r.sku === "abort") return r.sku
    if (r.sku === "miss") {
      data.misses++
      receipts.push({ ...r, kind: "refused" })
      return "miss"
    }
    data.placed++
    receipts.push({ ...r, kind: "done" })
    queue.push({ id: String(queue.length + 1), sku: r.sku, tries: 0, state: "waiting", at: now })
    return "done"
  }
  function look(allowed: boolean) {
    if (!allowed) return null
    clocks++
    return data.placed
  }
  function carry(id: string, now: number) {
    const item = queue.find((x) => x.id === id)
    if (!item || item.state === "sent" || now < item.at) return null
    item.tries++
    accepted.set(id, item.sku)
    if (item.tries === 1) {
      item.at = now + 1000
      return { state: "waiting", waitMs: 1000 }
    }
    item.state = "sent"
    return { state: "sent", waitMs: null }
  }
  return { receipts, queue, accepted, data, submit, look, carry, clocks: () => clocks }
}

async function sequence(seed: number, mode: Mode) {
  const draw = random(seed)
  const log = memoryObserver({ limit: 1000 })
  const observe =
    mode === "capture"
      ? log.observe
      : mode === "failing"
        ? () => {
            throw Error("offline")
          }
        : undefined
  const visited = new Set<string>()
  const first = fixture(observe)
  // Ten independent stores per seed keep copy-on-commit snapshots small and shake out accidental shared state.
  for (let store = 0; store < 10; store++) {
    const f = store === 0 ? first : fixture(observe)
    const m = model()
    for (let step = 0; step < 100; step++) {
      const label = JSON.stringify({ seed, mode, store, step })
      try {
        const branch = draw(100)
        f.host.time += draw(1200)
        f.host.allowed = draw(5) !== 0
        const r: Request = {
          person: draw(12) === 0 ? "" : "person-" + draw(3),
          scope: "scope-" + draw(2),
          request: "request-" + draw(20),
          sku: ["empty", "miss", "abort", "sku-a", "sku-b", "sku-c"][draw(6)] ?? "sku-d",
        }
        const old = m.receipts[draw(m.receipts.length)]
        if (old && branch >= 70) {
          r.person = old.person
          r.request = old.request
          r.scope = old.scope
          r.sku = branch < 90 ? old.sku : "different"
        }
        f.host.person = r.person
        if (branch < 12) {
          const answer = await f.look(r.scope)
          assert.equal(answer, m.look(!!r.person && f.host.allowed), label)
          visited.add(answer === null ? "hidden" : "visible")
        } else if (branch < 30) {
          const id = String(draw(m.queue.length + 1) + 1)
          const answer = await f.carry(id)
          assert.deepEqual(answer, m.carry(id, f.host.time), label)
          visited.add(answer?.state ?? "skip")
        } else {
          const expected = m.submit(r, f.host.allowed, f.host.time)
          const answer = await f.place(r).then(
            (r) => (r.kind === "refused" ? r.because : r.kind),
            (error: unknown) => {
              if (error instanceof Error && error.message === "interrupted") return "abort"
              throw error
            },
          )
          assert.equal(answer, expected, label)
          visited.add(answer)
        }
        const state = f.db.snapshot()
        assert.deepEqual(state.data, m.data, label)
        assert.equal(f.host.clocks, m.clocks(), label)
        assert.deepEqual(f.accepted, m.accepted, label)
        assert.deepEqual(
          state.history.map((x) => [x.person, x.request, x.scope, x.kind]),
          m.receipts.map((x) => [x.person, x.request, x.scope, x.kind]),
          label,
        )
        assert.deepEqual(
          state.jobs.map((x) => [x.id, x.tries, x.state, x.payload]),
          m.queue.map((x) => [x.id, x.tries, x.state, x.state === "sent" ? undefined : { sku: x.sku }]),
          label,
        )
      } catch (error) {
        throw new Error("Reproduce with " + label, { cause: error })
      }
    }
  }
  assert.deepEqual([...visited].sort(), [
    "abort",
    "already",
    "denied",
    "done",
    "empty",
    "hidden",
    "miss",
    "otherTerms",
    "sent",
    "signedOut",
    "skip",
    "visible",
    "waiting",
  ])
  if (observe) {
    const stats = observerStats(observe)
    assert.equal(stats.attempts, 1000)
    assert.equal(stats.failed, mode === "failing" ? 1000 : 0)
  }
  if (mode === "capture") {
    const snapshot = log.snapshot()
    assert.equal(snapshot.records.length, 1000)
    assert.deepEqual(coverage(first.manifest, snapshot).issues, [], "invalid evidence for seed " + seed)
  }
}
for (const mode of ["disabled", "capture", "failing"] satisfies Mode[]) {
  for (const seed of seeds) await sequence(seed, mode)
  console.log("Generated", mode, seeds.length * 1000, "transitions. Seeds", seeds.join(","))
}

async function storms() {
  const tape = memoryObserver({ limit: 800 })
  const { place, db } = fixture(tape.observe)
  for (let i = 0; i < 20; i++) {
    for (const sku of ["sku", "miss"]) {
      const request = { sku, person: "reader", scope: "east", request: sku + i }
      const group = await Promise.all(Array.from({ length: 20 }, () => place(request)))
      if (sku === "miss") assert(group.every((r) => r.kind === "refused" && r.because === "miss"))
      else {
        assert.equal(group.filter((r) => r.kind === "done").length, 1)
        assert.equal(group.filter((r) => r.kind === "already").length, 19)
      }
    }
    const state = db.snapshot()
    assert.deepEqual(state.data, { placed: i + 1, misses: i + 1 })
    assert.equal(state.history.length, (i + 1) * 2)
    assert.equal(state.jobs.length, i + 1)
  }
  const { records } = tape.snapshot()
  assert.equal(records.length, 800)
  assert.equal(records.filter((r) => r.kind === "action" && r.history === "stored").length, 40)
  assert.equal(records.filter((r) => r.kind === "action" && r.history === "replay").length, 760)
  console.log("Duplicate storm passed 20 groups each of 20 positive and 20 counted requests.")
}
await storms()

for (const policy of [retryPolicy(), retryPolicy({ initialMs: 3, maxMs: 12, leaseMs: 120, lifetimeMs: 3000 })]) {
  const createdAt = 0
  const item = { createdAt, at: 10, tries: 0, policy, state: "waiting" } satisfies Parameters<
    typeof claimDelivery
  >[0]
  for (const offset of [-1, 0, 1]) {
    const waiting = claimDelivery(item, 10 + offset)
    assert.equal(waiting?.state ?? null, offset < 0 ? null : "sending")
    const leased = { ...item, state: "sending", tries: 1, at: policy.leaseMs } satisfies Parameters<
      typeof claimDelivery
    >[0]
    assert.equal(claimDelivery(leased, policy.leaseMs + offset)?.state ?? null, offset < 0 ? null : "sending")
    assert.equal(claimDelivery(item, policy.lifetimeMs + offset)?.state, offset < 0 ? "sending" : "gaveUp")
    assert.equal(
      finishDelivery(leased, 1, false, policy.lifetimeMs + offset)?.state,
      offset < 0 ? "waiting" : "gaveUp",
    )
    assert.equal(finishDelivery(leased, 1, true, policy.lifetimeMs + offset)?.state, "sent")
  }
  for (let attempt = 1; attempt <= 18; attempt++) {
    const result = finishDelivery({ ...item, state: "sending", tries: attempt }, attempt, false, 100)
    const delays =
      policy.initialMs === 1000 ? [1000, 2000, 4000, 8000, 16000, 32000, 64000, 128000, 256000] : [3, 6]
    assert.equal(result?.waitMs, delays[attempt - 1] ?? policy.maxMs)
  }
}
console.log("Due, lease, expiry, in-flight success and capped retry boundaries passed.")
