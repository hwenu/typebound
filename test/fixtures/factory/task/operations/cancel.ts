import { operation } from "typebound"
import { manager } from "../../roles.ts"
import { TaskCancelled } from "../events.ts"
import { Task } from "../record.ts"

export const cancel = operation(Task, {
  does: "Stop building this. Every run still going is stopped too.",
  who: manager,
  emits: TaskCancelled,
})
