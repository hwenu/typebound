import { v } from "convex/values"
import { memoryObserver } from "typebound/testing"
import { errands, history } from "typebound/convex/durable"
import { components, internal } from "./_generated/api"
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server"
import { desk } from "../desk"
import { first, equal } from "../suite"

const ledger = components.ledger
const counter = desk<MutationCtx>(async (tx, kind) => {
  await tx.db.insert("entries", { kind })
})
export const request = internalMutation({
  args: { request: v.string(), book: v.string() },
  handler: async (tx, args) => {
    const tape = memoryObserver()
    const answer = await counter.submit(
      tx,
      { ...first, ...args },
      {
        history: history(ledger),
        enqueue: errands(ledger, internal.proof.pause),
      },
      tape.observe,
    )
    const { records } = tape.snapshot()
    const [result] = records
    if (records.length !== 1 || result?.kind !== "action" || result.outcome !== answer.kind)
      throw Error("one completion per mutation")
    return {
      kind: answer.kind,
      reason: answer.kind === "refused" ? answer.because : "",
      history: result.history,
      linked: !!result.links[0]?.job,
    }
  },
})

// Concurrent mutation transactions through the real host. Inspect state independently of the records.
export const run = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    const initial = await ctx.runQuery(internal.proof.inspect, {})
    const elapsed: number[] = []
    for (let round = 1; round <= 20; round++) {
      for (const book of ["open", "closed"]) {
        const request = "storm-" + book + "-" + round
        const start = Date.now()
        const results = await Promise.all(
          Array.from({ length: 20 }, () => ctx.runMutation(internal.storm.request, { book, request })),
        )
        elapsed.push(Date.now() - start)
        const count = (kind: string) => results.filter((row) => row.kind === kind).length
        const accepted = book === "open"
        if (accepted) {
          equal(count("done"), 1, "one success")
          equal(count("already"), 19, "nineteen replays")
        } else {
          equal(
            results.filter((row) => row.kind === "refused" && row.reason === "closed").length,
            20,
            "counted refusals",
          )
        }
        equal(results.filter((row) => row.history === "stored").length, 1, "one stored decision")
        equal(results.filter((row) => row.history === "replay").length, 19, "nineteen replay observations")
        equal(results.filter((row) => row.linked).length, accepted ? 1 : 0, "linked jobs")
        const receipt = await ctx.runQuery(ledger.history.find, { person: first.person ?? "", request })
        equal(receipt?.kind, accepted ? "done" : "refused", "one unique durable receipt")
      }
      const state = await ctx.runQuery(internal.proof.inspect, {})
      equal(
        state.entries.slice(initial.entries.length),
        Array.from({ length: round }, () => ["reserved", "declined"]).flat(),
        "one write per batch",
      )
      equal(state.jobs.length, initial.jobs.length + round, "one job per successful batch")
      equal(state.receipts, initial.receipts + round, "one visible receipt per successful batch")
      equal(state.prints, initial.prints, "paused provider")
    }
    elapsed.sort((a, b) => a - b)
    return (
      "800 concurrent submissions in 40 batches. Batch time in ms p50 " +
      elapsed[19] +
      ", p95 " +
      elapsed[37] +
      ", p99 " +
      elapsed[39] +
      "."
    )
  },
})
