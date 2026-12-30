import { create, fixed, integer, text } from "typebound"
import { manager } from "../../roles.ts"
import { TaskPlanned } from "../events.ts"
import { Task } from "../record.ts"

export const plan = create(Task, {
  does: "Add something to build, with the most it may cost.",
  who: manager,
  input: { title: text, budget: integer },
  sets: { title: "input", budget: "input", spent: fixed(0) },
  emits: TaskPlanned,
})
