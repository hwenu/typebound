import { save, TypeboundError, type Schema } from "../../index.js"
import { args, operations } from "../../convex.js"
import { v } from "convex/values"
import type { DeliveryResult } from "../../durable/index.js"
import type { DurableComponent } from "./types.js"
export const reportReasons: readonly ["unknownErrand", "alreadyEnded"] = ["unknownErrand", "alreadyEnded"]
Object.freeze(reportReasons)
const { action, write } = operations
const receipt: Schema<DeliveryResult> = {
  parse(value) {
    if (value && typeof value === "object" && "state" in value && "waitMs" in value) {
      const { state, waitMs } = value
      if (state === "waiting" && typeof waitMs === "number" && waitMs > 0 && Number.isSafeInteger(waitMs))
        return { state, waitMs }
      if ((state === "sent" || state === "gaveUp") && waitMs === null) return { state, waitMs }
    }
    throw new TypeboundError("receipt", "Invalid errand report")
  },
}

export function reported(component: DurableComponent) {
  const end = write(
    "errands.end",
    async (tx, input: { id: string; sent: boolean; attempt: number; now: number }) => {
      const result = await tx.runMutation(component.errands.end, input)
      if (!result) throw new Error("Delivery attempt is no longer active")
      return result
    },
  )
  const report = action({
    name: "errands.report",
    needs: "system",
    input: args({ errand: v.string(), sent: v.boolean(), attempt: v.number() }),
    reads: (db, { input }) => db.runQuery(component.errands.get, { id: input.errand }),
    refuse: [
      [reportReasons[0], ({ facts }) => !facts],
      [reportReasons[1], ({ facts, input }) => facts?.state !== "sending" || facts.tries !== input.attempt],
    ],
    effects: [end],
    change: ({ input, now }) => [save(end({ id: input.errand, sent: input.sent, attempt: input.attempt, now }))],
    receipt,
  })
  return { report, set: { name: "errands", actions: [report] } }
}
