import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"

export const policyFields = v.object({
  initialMs: v.number(),
  maxMs: v.number(),
  leaseMs: v.number(),
  lifetimeMs: v.number(),
})
export default defineSchema({
  // Global `(person, request)` receipts + secret-free done history lines (counted-refusal traces excluded from lists).
  history: defineTable({
    kind: v.union(v.literal("done"), v.literal("refused")),
    person: v.string(),
    request: v.string(),
    company: v.string(),
    action: v.string(),
    terms: v.string(),
    gave: v.optional(v.any()),
    refused: v.optional(
      v.object({
        because: v.string(),
        about: v.optional(v.record(v.string(), v.any())),
      }),
    ),
    at: v.number(),
  })
    .index("receipt", ["person", "request"])
    .index("doneAt", ["kind", "at"])
    .index("companyDoneAt", ["company", "kind", "at"])
    .index("personDoneAt", ["person", "kind", "at"]),

  // Generic outbox. Explicit `createdAt` & `at` from ClockPort; `payload` cleared on `sent` or `gaveUp`.
  errands: defineTable({
    kind: v.string(),
    policy: v.optional(policyFields),
    payload: v.optional(v.any()),
    state: v.union(v.literal("waiting"), v.literal("sending"), v.literal("sent"), v.literal("gaveUp")),
    tries: v.number(),
    createdAt: v.number(),
    at: v.number(),
  }).index("state", ["state", "at"]),
})
