import { fixed, operation, system } from "typebound"
import { RunFailed } from "../events.ts"
import { Run } from "../record.ts"

export const giveUp = operation(Run, {
  does: "The worker ran out of time.",
  who: system,
  sets: { why: fixed("Ran out of time") },
  emits: RunFailed,
})
