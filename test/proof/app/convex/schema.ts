import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"

export default defineSchema({
  entries: defineTable({ kind: v.string() }),
  prints: defineTable({ key: v.string(), book: v.string() }).index("key", ["key"]),
})
