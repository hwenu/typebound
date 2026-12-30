import { operation, system } from "typebound"
import { TaskFinished } from "../events.ts"
import { Task } from "../record.ts"

export const finish = operation(Task, {
  does: "Close the task.",
  who: system,
  sets: { finishedAt: "now" },
  emits: TaskFinished,
})
