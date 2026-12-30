import { operation, system } from "typebound"
import { RunResumed } from "../events.ts"
import { Run } from "../record.ts"

export const resume = operation(Run, {
  does: "Carry on, now the question is answered.",
  who: system,
  emits: RunResumed,
})
