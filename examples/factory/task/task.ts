import { read, thing } from "typebound"
import { manager } from "../roles.ts"
import { cancel } from "./operations/cancel.ts"
import { finish } from "./operations/finish.ts"
import { plan } from "./operations/plan.ts"
import { spend } from "./operations/spend.ts"
import { Task } from "./record.ts"
import { states } from "./states.ts"

const show = read(Task, { does: "Look at one task.", who: manager, shows: ["title", "budget", "spent"] })

export const task = thing(Task, {
  states,
  operations: { plan, spend, finish, cancel },
  reads: { show },
})
