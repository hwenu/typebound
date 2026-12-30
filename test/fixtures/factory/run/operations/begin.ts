import { operation, system, text } from "typebound"
import { RunBegan } from "../events.ts"
import { Run } from "../record.ts"

export const begin = operation(Run, {
  does: "The sandbox is up.",
  who: system,
  input: { sandbox: text },
  sets: { sandbox: "input" },
  emits: RunBegan,
})
