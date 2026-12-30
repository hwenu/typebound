import { operation } from "typebound"
import { reviewer } from "../../roles.ts"
import { RunRejected } from "../events.ts"
import { Run } from "../record.ts"

export const reject = operation(Run, {
  does: "Send it back to be done again.",
  who: reviewer,
  emits: RunRejected,
})
