import { v } from "convex/values"
import { bind, operations } from "typebound/convex"
import { catalogue } from "./catalogue"
import { internalMutation } from "./_generated/server"
import { internal } from "./_generated/api"

// Use the exact guide helper against a generated internal mutation.
export const insert = internalMutation({
  args: { label: v.string() },
  handler: (_ctx, { label }) => ({ id: label }),
})
const ref: Parameters<typeof catalogue>[0] = internal.tutorial.insert
const op = catalogue(ref)
const app = operations.compose({
  modules: [{ name: "catalogue", actions: [op] }],
  ports: { who: () => "reader", now: () => 1 },
})
export const create = internalMutation(bind(app).action(op))
