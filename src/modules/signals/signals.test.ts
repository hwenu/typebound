import assert from "node:assert/strict"
import { createServer } from "node:http"
import { test } from "node:test"
import { start } from "typebound"
import { audit, collect, lines, metrics, otlp, type Sink, type WideEvent } from "typebound/signals"
import { busy, good, world } from "../../../test/support/world.ts"

type World = ReturnType<typeof world>

/** A normal day: some work, some refusals, a repeat and a question. */
async function day(w: World) {
  const { run } = await busy(w)
  await w.pi.run.submit(run, { files: [] })
  await w.pi.run.submit(run, { files: ["a"] }, { request: "r" })
  await w.pi.run.submit(run, { files: ["a"] }, { request: "r" })
  await w.bo.run.approve(run)
  return run
}

const check = (w: World, signals: Pick<World["signals"], "events" | "spans"> = w.signals) =>
  audit({ live: w.live, signals, metrics: w.numbers })

test("the audit finds nothing wrong with a normal day", async () => {
  const w = world()
  await day(w)
  assert.deepEqual(await check(w), [])
})

test("the audit notices a missing wide event", async () => {
  const w = world()
  await day(w)
  const events = w.signals.events.filter((event) => event.name !== "run.approve")
  const found = await check(w, { ...w.signals, events })
  assert.ok(found.includes("run.approve was attempted 1 times but has 0 wide events."))
  assert.ok(found.some((one) => one.startsWith("task.finish in trace")))
})

test("the audit notices a wide event sent twice", async () => {
  const w = world()
  await day(w)
  const events = [...w.signals.events, ...w.signals.events.slice(-1)]
  assert.ok(
    (await check(w, { ...w.signals, events })).includes(
      "run.approve was attempted 1 times but has 2 wide events.",
    ),
  )
})

test("the audit notices a span with the wrong parent", async () => {
  const w = world()
  await day(w)
  const spans = w.signals.spans.map((span) =>
    span.name === "task.finish" ? { ...span, parent: "0000000000000001" } : span,
  )
  assert.deepEqual(await check(w, { ...w.signals, spans }), ["The span task.finish has lost its parent."])
})

test("the audit notices a refusal marked as an error", async () => {
  const w = world()
  await day(w)
  const spans = w.signals.spans.map((span) =>
    span.outcome === "NoFiles" ? { ...span, status: "error" as const } : span,
  )
  assert.deepEqual(await check(w, { ...w.signals, spans }), [
    "The span run.submit is error, but it ended as NoFiles.",
  ])
})

test("the audit notices something saved twice", async () => {
  const w = world()
  await day(w)
  const [row] = w.db.rows("typeboundHistory").filter((one) => one["operation"] === "run.approve")
  assert.ok(row)
  await w.db.transaction((tx) => tx.put("typeboundHistory", { ...row, id: "again" }))
  assert.deepEqual(await check(w), [
    `run.approve in trace ${row["trace"]} was saved 2 times, but the signals say 1.`,
  ])
})

test("the audit notices metrics that missed something", async () => {
  const w = world()
  await day(w)
  const found = await audit({ live: w.live, signals: w.signals, metrics: metrics() })
  assert.ok(found.includes("run.approve ending as done has 1 wide events but the metrics say 0."))
})

test("private fields never reach a signal, and logged ones do", async () => {
  const w = world()
  const secret = "canary-8841"
  const task = good(await w.ada.task.plan({ title: secret, budget: 500 })).id
  const run = good(await w.ada.run.open({ task, worker: "pi", cost: 200 })).id
  await w.live.tick()
  await w.pi.run.submit(run, { files: [secret] })
  await w.live.ask({
    name: "run.submit",
    actor: { id: "pi", roles: ["worker"] },
    id: run,
    input: { files: secret },
  })
  assert.equal(JSON.stringify([w.signals, w.numbers.read()]).includes(secret), false)
  assert.deepEqual(w.signals.events[0]?.logged, { budget: 500, spent: 0 })
})

test("a sink that breaks never stops the work", async () => {
  const w = world()
  const broken: string[] = []
  const bad: Sink[] = [
    {
      event: () => {
        throw new Error("full")
      },
    },
    {
      event: async () => {
        throw new Error("offline")
      },
    },
    {
      span: () => {
        throw new Error("full")
      },
    },
  ]
  const { app, engine } = w.live
  const live = start(app, {
    store: w.db,
    work: engine.work as never,
    telemetry: bad,
    onBroken: (_, about) => broken.push(about),
  })
  assert.equal((await live.as({ id: "ada", roles: ["manager"] }).task.plan({ title: "x", budget: 1 })).ok, true)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual([...new Set(broken)], ["telemetry"])
})

test("metrics add up attempts and logged numbers, with only names from the plan as labels", async () => {
  const w = world()
  await day(w)
  await w.live.ask({ name: "made-up-by-a-stranger", actor: { id: "eve", roles: [] } })
  const { attempts } = w.numbers.read()
  const submits = attempts
    .filter(({ name }) => name === "run.submit")
    .map(({ outcome, group, count }) => [outcome, group, count])
  assert.deepEqual(submits, [
    ["NoFiles", "business", 1],
    ["done", "done", 2],
  ])
  assert.equal(
    attempts.some(({ name }) => name.includes("stranger")),
    false,
  )
  for (const { count, buckets } of attempts)
    assert.equal(
      buckets.reduce((sum, one) => sum + one, 0),
      count,
    )
})

test("lines prints one searchable line per attempt", async () => {
  const printed: string[] = []
  const sink = lines((line) => printed.push(line))
  const w = world()
  await day(w)
  for (const event of w.signals.events) sink.event?.(event)
  assert.equal(printed.length, w.signals.events.length)
  const last: WideEvent = JSON.parse(printed.at(-1) ?? "")
  assert.equal(last.name, "run.approve")
})

test("everything reaches an OpenTelemetry collector, linked together", async () => {
  const got: Record<string, any[]> = {}
  const server = createServer(async (request, response) => {
    let body = ""
    for await (const chunk of request) body += chunk
    ;(got[request.url ?? ""] ??= []).push(JSON.parse(body))
    response.end("{}")
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const address = server.address()
  const url = `http://localhost:${typeof address === "object" ? address?.port : ""}`
  const sender = otlp({ url, service: "factory" })
  const w = world()
  await day(w)
  const all = collect()
  for (const event of w.signals.events) (sender.event(event), all.event(event))
  for (const span of w.signals.spans) sender.span(span)
  await sender.flush()
  server.close()

  const spans = got["/v1/traces"]?.[0].resourceSpans[0].scopeSpans[0].spans
  const logs = got["/v1/logs"]?.[0].resourceLogs[0].scopeLogs[0].logRecords
  const sent = got["/v1/metrics"]?.[0].resourceMetrics[0].scopeMetrics[0].metrics
  assert.equal(spans.length, w.signals.spans.length)
  assert.equal(logs.length, w.signals.events.length)
  const approve = logs.find((log: any) => log.eventName === "run.approve")
  assert.ok(spans.some((span: any) => span.spanId === approve.spanId && span.traceId === approve.traceId))
  const counted = sent[0].histogram.dataPoints.reduce((sum: number, point: any) => sum + Number(point.count), 0)
  assert.equal(counted, w.signals.events.length)
})

test("a collector that is down loses signals, not work, and says so", async () => {
  const lost: unknown[] = []
  const sender = otlp({
    url: "http://localhost:1",
    service: "factory",
    every: 1,
    onLost: (error) => lost.push(error),
  })
  const w = world()
  await day(w)
  for (const event of w.signals.events) sender.event(event)
  while (!lost.length) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(lost.length, 1)
})
