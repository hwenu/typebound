import type { FunctionReturnType } from "convex/server"
import type { CarryCtx, Carrying } from "./types.js"
import { delivery } from "../../durable/observe.js"
import { MAX_BACKOFF_MS } from "../../durable/index.js"
/** Claims one errand, dispatches to `deps.carriers[kind]`, reports outcome, and schedules retry if still waiting. */
export async function carry(ctx: CarryCtx, deps: Carrying, id: string, force = false): Promise<void> {
  const attempt = delivery(deps, ctx, deps.carriers, "convex", id)
  try {
    const now = await deps.clock.now(ctx)
    attempt?.claim()
    const claimed = await ctx.runMutation(deps.component.errands.claim, { id, now, force })
    if (!claimed) {
      // Guard against timer jitter waking `again` slightly before `errand.at`: reschedule instead of dropping.
      attempt?.lookup()
      const pending = await ctx.runQuery(deps.component.errands.get, { id })
      if (pending && pending.state === "waiting" && pending.at > now) {
        attempt?.early()
        await ctx.scheduler.runAfter(Math.min(pending.at - now, MAX_BACKOFF_MS) + 10, deps.again, { id })
        attempt?.skipped("early")
      } else attempt?.skipped(!pending ? undefined : pending.state === "gaveUp" ? "gaveUp" : "skipped")
      return
    }
    attempt?.start(claimed.kind, claimed.attempt)
    const outcome = await deps.carriers.deliver(ctx, claimed.kind, {
      id,
      payload: claimed.payload,
      attempt: claimed.attempt,
    })
    attempt?.delivered(outcome)
    const sent = outcome === "done"
    const answer = await ctx.runMutation(deps.report, {
      request: `${id}:${claimed.attempt}`,
      input: { errand: id, sent, attempt: claimed.attempt },
    })
    if (
      !sent &&
      (answer.kind === "done" || answer.kind === "already") &&
      answer.state === "waiting" &&
      answer.waitMs != null
    ) {
      attempt?.scheduling(answer.kind, answer.waitMs)
      await ctx.scheduler.runAfter(answer.waitMs, deps.again, { id })
    }
    if (answer.kind === "done" || answer.kind === "already") attempt?.finish(answer, answer.kind)
    else
      attempt?.finish(null, answer.kind === "refused" && answer.because === "alreadyEnded" ? "stale" : "rejected")
  } catch (error) {
    attempt?.failed(error)
    throw error
  }
}

/** Re-schedules any due unfinished errands (including ones whose carrier died before releasing its lease). */
export async function sweep(ctx: CarryCtx, deps: Carrying): Promise<void> {
  const now = await deps.clock.now(ctx)
  for await (const errand of pending(ctx, deps, now, true)) {
    if (errand.due) await ctx.scheduler.runAfter(0, deps.again, { id: errand.id })
  }
}

/** Forces every open errand to try once now, and waits briefly for any in-flight carriers. */
export async function settle(ctx: CarryCtx, deps: Carrying): Promise<void> {
  const initialNow = await deps.clock.now(ctx)
  // Snapshot before changing indexed times, or a rescheduled job can reappear on a later page.
  const ids = new Set<string>()
  for await (const job of pending(ctx, deps, initialNow)) ids.add(job.id)
  const failures: unknown[] = []
  for (const id of ids) {
    try {
      await carry(ctx, deps, id, true)
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length) throw new AggregateError(failures, "One or more deliveries failed")
  for (let tries = 0; tries < 200; tries++) {
    const now = await deps.clock.now(ctx)
    let sending = false
    for await (const job of pending(ctx, deps, now)) {
      if (job.state === "sending" && !job.due) {
        sending = true
        break
      }
    }
    if (!sending) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

// Cursor paging keeps later jobs reachable even when earlier jobs are waiting on retries.
async function* pending(ctx: CarryCtx, deps: Carrying, now: number, dueOnly = false) {
  const states: ("waiting" | "sending")[] = ["sending", "waiting"]
  for (const state of states) {
    let cursor: string | null = null
    while (true) {
      const result: FunctionReturnType<typeof deps.component.errands.page> = await ctx.runQuery(
        deps.component.errands.page,
        { state, now, cursor, dueOnly },
      )
      yield* result.rows
      if (result.done) break
      cursor = result.cursor
    }
  }
}
