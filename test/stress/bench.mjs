import { strict as assert } from "node:assert"
import { cpus, platform } from "node:os"
import { performance } from "node:perf_hooks"
import * as current from "typebound"
import { memoryObserver } from "typebound/testing"
import * as baseline from "./baseline/package/dist/index.js"

const warm = 2000,
  count = 10000
function fixture(lib, kind, observe) {
  const { action, view, write, compose } = lib.typebound()
  const store = { total: 0 }
  const add = write("orders.add", (tx) => {
    tx.total++
  })
  const common = { needs: "yourself", input: lib.fields({}) }
  const place = action({
    ...common,
    name: "order",
    reads: () => null,
    refuse: [],
    effects: [add],
    change: () => [add()],
    receipt: lib.fields({}),
  })
  const read = view({ ...common, name: "count", show: (tx) => tx.total })
  const app = compose({
    modules: [{ name: "orders", actions: [place], views: [read] }],
    ports: { who: () => "user", now: () => 1 },
    observe,
  })
  const call = { input: {} }
  return kind === "action" ? () => app.run(place, store, call) : () => app.look(read, store, call)
}
function heap() {
  global.gc()
  return process.memoryUsage().heapUsed
}
function percentile(sorted, p) {
  return sorted[Math.ceil(sorted.length * p) - 1]
}
async function measure(run) {
  const values = new Float64Array(count)
  const before = heap()
  const start = performance.now()
  for (let i = 0; i < count; i++) {
    const t = performance.now()
    await run()
    values[i] = 1000 * (performance.now() - t)
  }
  const elapsed = performance.now() - start
  const growth = process.memoryUsage().heapUsed - before
  const retained = heap() - before
  values.sort()
  return {
    ops: Math.round((count * 1000) / elapsed),
    p50: percentile(values, 0.5),
    p95: percentile(values, 0.95),
    p99: percentile(values, 0.99),
    heapDelta: growth,
    retained,
  }
}
console.log(
  "Performance environment",
  platform(),
  process.version,
  cpus()[0]?.model,
  cpus().length,
  "logical cores. Latencies in microseconds, heap in bytes.",
)
for (const kind of ["action", "view"]) {
  const tape = memoryObserver({ limit: count })
  const runs = {
    baseline: fixture(baseline, kind),
    disabled: fixture(current, kind),
    capture: fixture(current, kind, tape.observe),
  }
  const times = { baseline: [], disabled: [], capture: [] }
  for (const run of Object.values(runs)) for (let i = 0; i < warm; i++) await run()
  const names = Object.keys(runs)
  for (let round = 0; round < 5; round++) {
    for (const name of names) {
      tape.reset()
      const metrics = await measure(runs[name])
      if (name === "capture") assert.equal(tape.snapshot().records.length, count)
      times[name].push(metrics)
      console.log("sample", kind, round, name, JSON.stringify(metrics))
    }
    names.push(names.shift())
  }
  const median = {}
  for (const name of names) {
    median[name] = Object.fromEntries(
      Object.keys(times[name][0]).map((key) => [
        key,
        percentile(
          times[name].map((sample) => sample[key]).sort((a, b) => a - b),
          0.5,
        ),
      ]),
    )
  }
  console.log("median", kind, JSON.stringify(median))
  const p = median.baseline.p95
  for (const [name, percent, absolute] of [
    ["disabled", 0.1, 5],
    ["capture", 0.25, 20],
  ]) {
    const allowed = p + Math.max(percent * p, absolute)
    assert(
      median[name].p95 <= allowed,
      kind + " " + name + " median p95 " + median[name].p95 + " exceeds " + allowed + " microseconds",
    )
  }
}

for (const mode of ["buffer", "stalled"]) {
  const tape = memoryObserver({ limit: 128 })
  const blocked = new Promise(() => {})
  const observer = mode === "buffer" ? tape.observe : () => blocked
  const run = fixture(current, "view", observer)
  const growth = []
  const initial = heap()
  for (let batch = 0; batch < 10; batch++) {
    for (let i = 0; i < 10000; i++) assert.equal(await run(), 0)
    growth.push(heap() - initial)
  }
  const stats = current.observerStats(observer)
  assert.equal(stats.attempts, 100000)
  assert.equal(stats.failed, 0)
  if (mode === "buffer") {
    assert.equal(tape.snapshot().records.length, 128)
    assert.equal(tape.snapshot().dropped, 99872)
    tape.reset()
    assert.deepEqual(tape.snapshot(), { records: [], dropped: 0 })
  } else {
    assert.equal(stats.pending, 16)
    assert.equal(stats.dropped, 99984)
  }
  console.log("soak", mode, JSON.stringify({ stats, heapDeltaPer10000: growth }))
}
