import { operation, system } from "typebound"
import { RunPaused } from "../events.ts"
import { Run } from "../record.ts"

export const pause = operation(Run, {
  does: "Wait for a person to answer the worker's question.",
  who: system.namedIn("worker"),
  emits: RunPaused,
})
