import { operation, system } from "typebound"
import { RunStopped } from "../events.ts"
import { Run } from "../record.ts"

export const stop = operation(Run, {
  does: "Stop, because the task was cancelled.",
  who: system,
  emits: RunStopped,
})
