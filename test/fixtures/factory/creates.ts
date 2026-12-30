import { create, fixed, id, integer, person, text } from "typebound"
import { QuestionAsked, RunOpened, TaskPlanned } from "./events.ts"
import { Question, Run, Task } from "./records.ts"
import { manager, worker } from "./roles.ts"

export const plan = create(Task, {
  does: "Add something to build, with the most it may cost.",
  who: manager,
  input: { title: text, budget: integer },
  sets: { title: "input", budget: "input", spent: fixed(0) },
  emits: TaskPlanned,
})

export const open = create(Run, {
  does: "Give a task to a worker, with the money this try may use.",
  who: manager,
  input: { task: id("task"), worker: person, cost: integer },
  sets: { task: "input", worker: "input", cost: "input" },
  emits: RunOpened,
})

export const ask = create(Question, {
  does: "Ask a person to decide something. The run waits until they do.",
  who: worker,
  input: { run: id("run"), asks: text },
  sets: { run: "input", asks: "input", askedBy: "actor" },
  emits: QuestionAsked,
})
