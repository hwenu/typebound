import { operation, system, text } from "typebound"
import { RunFailed } from "../events.ts"
import { Run } from "../record.ts"

export const fail = operation(Run, {
  does: "The sandbox was refused.",
  who: system,
  input: { why: text },
  sets: { why: "input" },
  emits: RunFailed,
})
