import { v } from "convex/values"
import { TypeboundError } from "typebound"
import { api, components, internal } from "./_generated/api"
import {
  internalAction,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
} from "./_generated/server"
import { bind, operations } from "typebound/convex"
import { carrier, carriersFor, retryPolicy } from "typebound/durable"
import { carry, errands, history, reported, sweep, type CarryCtx, type Carrying } from "typebound/convex/durable"
import { desk, print } from "../desk"
import { equal, exercise, first } from "../suite"

const ledger = components.ledger
const counter = desk<MutationCtx>(async (ctx, kind) => {
  await ctx.db.insert("entries", { kind })
})
const worker: Carrying["again"] = internal.proof.deliver
const paused: Carrying["again"] = internal.proof.pause
const storage = history(ledger)
const reporter = reported(ledger)
const system = operations.compose({
  modules: [reporter.set],
  ports: { who: () => null, now: () => 0, history: storage },
})
export const report = internalMutation(bind(system).system(reporter.report))

// A separate transaction represents a printer that remembers accepted keys.
export const accept = internalMutation({
  args: { key: v.string(), book: v.string() },
  handler: async (ctx, args) => {
    const old = await ctx.db
      .query("prints")
      .withIndex("key", (q) => q.eq("key", args.key))
      .unique()
    if (old) equal(old.book, args.book, "stable payload")
    else await ctx.db.insert("prints", args)
  },
})

function delivery(now: number, again: Carrying["again"]): Carrying {
  return {
    component: ledger,
    clock: { now: () => now },
    again,
    report: internal.proof.report,
    carriers: carriersFor(counter.modules, [
      carrier(print, async (ctx: CarryCtx, { id, payload, attempt }) => {
        await ctx.runMutation(internal.proof.accept, { key: id, book: payload.book })
        return payload.book === first.book && attempt === 1 ? "retry" : "done"
      }),
    ]),
  }
}

// Hold scheduled attempts during clock-driven tests. Live orders and sweeps run the real worker.
export const pause = internalAction({ args: { id: v.string() }, handler: () => null })
export const deliver = internalAction({
  args: { id: v.string() },
  handler: (ctx, { id }) => carry(ctx, delivery(60000, worker), id),
})
export const submit = internalMutation({
  args: {
    request: v.string(),
    book: v.string(),
    person: v.union(v.string(), v.null()),
    scope: v.string(),
    access: v.boolean(),
    cancel: v.boolean(),
    fault: v.string(),
  },
  handler: (ctx, call) => {
    const enqueue = errands(ledger, call.request === "live" ? worker : paused)
    return counter.submit(ctx, call, {
      history: storage,
      enqueue(tx, job) {
        if (call.fault !== "schedule") return enqueue(tx, job)
        const scheduler = {
          ...tx.scheduler,
          runAfter() {
            throw Error("stop at schedule")
          },
        }
        return enqueue({ ...tx, scheduler }, job)
      },
    })
  },
})

export const inspect = internalQuery({
  args: {},
  handler: async (ctx) => ({
    entries: (await ctx.db.query("entries").collect()).map((x) => x.kind),
    receipts: (await ctx.runQuery(ledger.history.list, { actionPrefix: "desk" })).length,
    jobs: (await ctx.runQuery(ledger.errands.open, { now: 60000 })).map((x) => x.id),
    prints: (await ctx.db.query("prints").collect()).length,
  }),
})

const { errands: jobs } = ledger
const backlog = 102

async function waitForPrints(ctx: ActionCtx, expected: number, pending = 0) {
  for (let i = 0; i < 150; i++) {
    const current = await ctx.runQuery(internal.proof.inspect, {})
    if (current.prints === expected && current.jobs.length === pending) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw Error("Timed out waiting for " + expected + " completed prints")
}

async function invalidStoredJobs(ctx: ActionCtx) {
  const failedIds = []
  for (const bad of [
    { kind: print.name, payload: { book: 1 } },
    { kind: "old.unhandled", payload: { book: first.book } },
  ]) {
    const id = await ctx.runMutation(jobs.save, { ...bad, now: 0 })
    let failed = false
    try {
      await carry(ctx, delivery(0, paused), id)
    } catch (error) {
      if (!(error instanceof TypeboundError)) throw error
      failed = true
    }
    equal(failed, true, "stored job must fail visibly")
    equal((await ctx.runQuery(jobs.get, { id }))?.state, "sending", "failed worker still has lease")
    equal((await ctx.runQuery(internal.proof.inspect, {})).prints, 1, "no invalid delivery")
    failedIds.push(id)
  }
  // Invalid work must not block scheduling or delivery of healthy jobs.
  equal((await ctx.runMutation(internal.proof.submit, live)).kind, "done", "automatic schedule")
  await waitForPrints(ctx, 2, failedIds.length)
  for (const id of failedIds) {
    await ctx.runMutation(jobs.claim, { id, now: 86400000, force: false })
    equal((await ctx.runQuery(jobs.get, { id }))?.state, "gaveUp", "invalid job expires")
  }
}

async function storedPolicy(ctx: ActionCtx) {
  const policy = retryPolicy({ initialMs: 12, leaseMs: 40, lifetimeMs: 125 })
  const id = await ctx.runMutation(jobs.save, { kind: print.name, payload: { book: "Short run" }, now: 0, policy })
  const claim = (now: number) => ctx.runMutation(jobs.claim, { id, now, force: false })
  equal((await claim(0))?.attempt, 1, "custom initial claim")
  equal(await claim(39), null, "custom lease in force")
  equal((await claim(40))?.attempt, 2, "custom lease due")
  const retry = await ctx.runMutation(jobs.end, { id, attempt: 2, sent: false, now: 40 })
  equal(retry?.waitMs, 24, "custom backoff")
  equal((await claim(124))?.attempt, 3, "custom lifetime")
  equal(
    (await ctx.runMutation(jobs.end, { id, attempt: 3, sent: true, now: 126 }))?.state,
    "sent",
    "success in flight at expiry",
  )
}

const live = { ...first, request: "live", book: "The Hobbit" }
export const check = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    const refusal = await ctx.runMutation(api.desk.check, { input: { label: "  " } })
    equal(refusal.kind === "refused" && refusal.because, "empty", "guide mutation")
    equal(await ctx.runQuery(api.desk.size, { input: { label: "Rivers" } }), 6, "guide query")
    const label = await ctx.runMutation(internal.tutorial.create, { input: { label: "  Fiction  " } })
    equal(label.kind === "done" && label.id, "Fiction", "guide component mutation")
    await exercise({
      submit: (value) => ctx.runMutation(internal.proof.submit, value),
      inspect: () => ctx.runQuery(internal.proof.inspect, {}),
      claim: (id, now) => ctx.runMutation(jobs.claim, { id, now, force: false }),
      end: (id, attempt, sent, now) => ctx.runMutation(jobs.end, { id, attempt, sent, now }),
      carry: (id, now) => carry(ctx, delivery(now, paused), id),
      state: (id) => ctx.runQuery(jobs.get, { id }),
    })
    await invalidStoredJobs(ctx)
    await storedPolicy(ctx)

    // Leave more than one page and a dead worker in the persistent outbox.
    for (let n = 0; n < backlog; n++) {
      const id = await ctx.runMutation(jobs.save, { kind: print.name, payload: { book: "Chapter " + n }, now: 0 })
      if (!n) equal((await ctx.runMutation(jobs.claim, { id, now: 0, force: false }))?.attempt, 1, "parked claim")
    }
    return "Shared suite and automatic delivery passed. Restart with pending work."
  },
})

export const restart = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    equal((await ctx.runMutation(internal.proof.submit, live)).kind, "already", "replay after restart")
    await sweep(ctx, delivery(60000, worker))
    await waitForPrints(ctx, 2 + backlog)
    const final = await ctx.runQuery(internal.proof.inspect, {})
    equal(final.receipts, 3, "persistent receipts")
    for (const row of await ctx.runQuery(ledger.history.list, { actionPrefix: "desk" }))
      equal(row.gave, { number: 1 }, "only the receipt, never a live ticket")
    equal(final.entries, ["declined", "reserved", "reserved", "reserved"], "one write per intent")
    const storms = await ctx.runAction(internal.storm.run, {})
    return "Recovered stale lease and " + (backlog - 1) + " waiting jobs without reprinting. " + storms
  },
})
