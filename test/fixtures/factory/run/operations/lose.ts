import { operation, system } from "typebound"
import { RunLost } from "../events.ts"
import { Run } from "../record.ts"

export const lose = operation(Run, {
  does: "The sandbox never answered. Nothing is sent twice.",
  who: system,
  emits: RunLost,
})
