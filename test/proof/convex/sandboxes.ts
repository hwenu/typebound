import { internalMutationGeneric } from "convex/server"
import { v } from "convex/values"

/** Part of the outside world that lives in Convex, to prove that an outside call can reach it. */
export const start = internalMutationGeneric({
  args: { worker: v.string() },
  handler: async () => "sent",
})
