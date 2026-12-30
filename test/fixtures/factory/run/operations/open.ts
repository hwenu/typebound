import { create, id, integer, person } from "typebound"
import { manager } from "../../roles.ts"
import { RunOpened } from "../events.ts"
import { Run } from "../record.ts"

export const open = create(Run, {
  does: "Give a task to a worker, with the money this try may use.",
  who: manager,
  input: { task: id("task"), worker: person, cost: integer },
  sets: { task: "input", worker: "input", cost: "input" },
  emits: RunOpened,
})
