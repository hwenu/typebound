import { TypeboundError } from "../../../schema.js"
import { v } from "convex/values"
import { mutation, query } from "../server.js"

const gave = v.record(v.string(), v.any())
const refusedShape = v.object({
  because: v.string(),
  about: v.optional(v.record(v.string(), v.any())),
})

export const find = query({
  args: { person: v.string(), request: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      kind: v.literal("done"),
      company: v.string(),
      action: v.string(),
      terms: v.string(),
      gave,
      at: v.number(),
    }),
    v.object({
      kind: v.literal("refused"),
      company: v.string(),
      action: v.string(),
      terms: v.string(),
      refused: refusedShape,
      at: v.number(),
    }),
  ),
  handler: async (ctx, a) => {
    const row = await ctx.db
      .query("history")
      .withIndex("receipt", (q) => q.eq("person", a.person).eq("request", a.request))
      .unique()
    if (!row) return null
    if (row.kind === "refused") {
      if (!row.refused) throw new Error("Missing counted refusal")
      return {
        kind: row.kind,
        company: row.company,
        action: row.action,
        terms: row.terms,
        refused: row.refused,
        at: row.at,
      }
    }
    return {
      kind: row.kind,
      company: row.company,
      action: row.action,
      terms: row.terms,
      gave: row.gave ?? {},
      at: row.at,
    }
  },
})

const common = {
  person: v.string(),
  request: v.string(),
  company: v.string(),
  action: v.string(),
  terms: v.string(),
  at: v.number(),
}

export const add = mutation({
  args: {
    line: v.union(
      v.object({ ...common, kind: v.literal("done"), gave }),
      v.object({ ...common, kind: v.literal("refused"), refused: refusedShape }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { line }) => {
    const previous = await ctx.db
      .query("history")
      .withIndex("receipt", (q) => q.eq("person", line.person).eq("request", line.request))
      .first()
    if (previous) throw new TypeboundError("receipt", "Duplicate receipt")
    await ctx.db.insert("history", line)
    return null
  },
})

/** List completed operations in time order. Counted refusals only serve request deduplication. */
export const list = query({
  args: {
    company: v.optional(v.string()),
    person: v.optional(v.string()),
    actionPrefix: v.optional(v.string()),
  },
  returns: v.array(
    v.object({
      company: v.string(),
      person: v.string(),
      request: v.string(),
      action: v.string(),
      terms: v.string(),
      gave,
      at: v.number(),
    }),
  ),
  handler: async (ctx, a) => {
    const { company, person } = a
    const rows =
      company !== undefined
        ? await ctx.db
            .query("history")
            .withIndex("companyDoneAt", (q) => q.eq("company", company).eq("kind", "done"))
            .collect()
        : person !== undefined
          ? await ctx.db
              .query("history")
              .withIndex("personDoneAt", (q) => q.eq("person", person).eq("kind", "done"))
              .collect()
          : await ctx.db
              .query("history")
              .withIndex("doneAt", (q) => q.eq("kind", "done"))
              .collect()
    const filtered = rows.filter(
      (r) =>
        (person === undefined || r.person === person) &&
        (!a.actionPrefix || r.action.startsWith(`${a.actionPrefix}.`)),
    )
    return filtered.map((r) => ({
      company: r.company,
      person: r.person,
      request: r.request,
      action: r.action,
      terms: r.terms,
      gave: r.gave ?? {},
      at: r.at,
    }))
  },
})
