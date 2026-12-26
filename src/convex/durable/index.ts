import { jobLink } from "../../correlation.js"
import type { Ports } from "../../host.js"
import type { ActionCtx, ViewCtx } from "../../convex.js"
import { hashTerms, retryPolicy, type RetryPolicy } from "../../durable/index.js"
import type { Carrying, DurableComponent } from "./types.js"
export { carry, settle, sweep } from "./carry.js"
export { reported } from "./report.js"
export type { CarryCtx, Carrying, DurableComponent } from "./types.js"

type Host = Ports<ViewCtx, ActionCtx>
/** Preserve existing rows, indexes and fingerprints across the library migration. */
export const history = (component: DurableComponent): NonNullable<Host["history"]> => ({
  terms: hashTerms,
  find: async (ctx, key) => {
    const stored = await ctx.runQuery(component.history.find, key)
    if (!stored) return null
    const { action, company: scope, terms, at } = stored
    return stored.kind === "done"
      ? { kind: "done", action, scope, terms, at, receipt: stored.gave }
      : { kind: "refused", action, scope, terms, at, ...stored.refused }
  },
  add: async (ctx, line) => {
    const { person, request, action, scope: company, terms, at } = line
    const row = { person, request, action, company, terms, at }
    if (line.kind === "done") {
      await ctx.runMutation(component.history.add, { line: { ...row, kind: "done", gave: line.receipt } })
    } else {
      const refused = { because: line.because, ...(line.about ? { about: line.about } : {}) }
      await ctx.runMutation(component.history.add, { line: { ...row, kind: "refused", refused } })
    }
  },
})

/** Save the job and schedule delivery within the same Convex transaction. */
export function errands(
  component: DurableComponent,
  worker: Carrying["again"],
  options?: RetryPolicy,
): NonNullable<Host["enqueue"]> {
  const policy = options && retryPolicy(options)
  return async (ctx, { name: kind, payload, now }, linked) => {
    const id = await ctx.runMutation(component.errands.save, { kind, payload, now, ...(policy && { policy }) })
    linked?.(jobLink("convex", id), true)
    await ctx.scheduler.runAfter(0, worker, { id })
  }
}
