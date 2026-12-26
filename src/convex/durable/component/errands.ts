import {
  claimDelivery,
  finishDelivery,
  retryPolicy,
  timestamp,
  type DeliveryResult,
} from "../../../durable/delivery.js"
import { v } from "convex/values"
import { mutation, query } from "../server.js"
import { policyFields } from "./schema.js"

export const save = mutation({
  args: { kind: v.string(), payload: v.any(), now: v.number(), policy: v.optional(policyFields) },
  returns: v.string(),
  handler: async (ctx, a): Promise<string> =>
    await ctx.db.insert("errands", {
      kind: a.kind,
      payload: a.payload,
      state: "waiting",
      tries: 0,
      createdAt: timestamp(a.now),
      ...(a.policy && { policy: retryPolicy(a.policy) }),
      at: a.now,
    }),
})

export const get = query({
  args: { id: v.string() },
  returns: v.union(
    v.null(),
    v.object({ state: v.string(), tries: v.number(), createdAt: v.number(), at: v.number() }),
  ),
  handler: async (ctx, a) => {
    const id = ctx.db.normalizeId("errands", a.id)
    const errand = id && (await ctx.db.get(id))
    return errand && { state: errand.state, tries: errand.tries, createdAt: errand.createdAt, at: errand.at }
  },
})

/** Claims a due errand (or any waiting errand when `force: true`) under a lease. */
export const claim = mutation({
  args: { id: v.string(), now: v.number(), force: v.boolean() },
  returns: v.union(v.null(), v.object({ kind: v.string(), payload: v.any(), attempt: v.number() })),
  handler: async (ctx, a) => {
    const id = ctx.db.normalizeId("errands", a.id)
    const errand = id && (await ctx.db.get(id))
    if (!errand) return null
    const next = claimDelivery(errand, a.now, a.force)
    if (!next) return null
    if (next.state === "gaveUp") {
      await ctx.db.patch(errand._id, { state: "gaveUp", payload: undefined })
      return null
    }
    await ctx.db.patch(errand._id, next)
    return { kind: errand.kind, payload: errand.payload, attempt: next.tries }
  },
})

/** Records one attempt's outcome. Clears payload on completion (`sent` or `gaveUp`). */
export const end = mutation({
  args: { id: v.string(), sent: v.boolean(), attempt: v.number(), now: v.number() },
  returns: v.union(
    v.null(),
    v.object({ state: v.literal("waiting"), waitMs: v.number() }),
    v.object({ state: v.union(v.literal("sent"), v.literal("gaveUp")), waitMs: v.null() }),
  ),
  handler: async (ctx, a): Promise<DeliveryResult | null> => {
    const id = ctx.db.normalizeId("errands", a.id)
    const errand = id && (await ctx.db.get(id))
    if (!errand) return null
    const result = finishDelivery(errand, a.attempt, a.sent, a.now)
    if (!result) return null
    if (result.state === "waiting") await ctx.db.patch(errand._id, { state: "waiting", at: a.now + result.waitMs })
    else await ctx.db.patch(errand._id, { state: result.state, payload: undefined })
    return result
  },
})

const summary = v.object({ id: v.string(), kind: v.string(), state: v.string(), due: v.boolean() })
export const page = query({
  args: {
    now: v.number(),
    state: v.union(v.literal("sending"), v.literal("waiting")),
    cursor: v.union(v.string(), v.null()),
    dueOnly: v.boolean(),
  },
  returns: v.object({ rows: v.array(summary), done: v.boolean(), cursor: v.string() }),
  handler: async (ctx, a) => {
    const result = await ctx.db
      .query("errands")
      .withIndex("state", (q) => (a.dueOnly ? q.eq("state", a.state).lte("at", a.now) : q.eq("state", a.state)))
      .paginate({ numItems: 100, cursor: a.cursor })
    return {
      rows: result.page.map((e) => ({ id: e._id, kind: e.kind, state: e.state, due: e.at <= a.now })),
      done: result.isDone,
      cursor: result.continueCursor,
    }
  },
})

/** Diagnostic preview, capped at 100 per state. Recovery uses page instead. */
export const open = query({
  args: { now: v.number() },
  returns: v.array(summary),
  handler: async (ctx, a) => {
    const openStates: ("waiting" | "sending")[] = ["waiting", "sending"]
    const found = []
    for (const state of openStates) {
      const rows = await ctx.db
        .query("errands")
        .withIndex("state", (q) => q.eq("state", state))
        .take(100)
      found.push(...rows.map((e) => ({ id: e._id, kind: e.kind, state: e.state, due: e.at <= a.now })))
    }
    return found
  },
})
