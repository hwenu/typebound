import { app, on, onEach } from "typebound"
import { QuestionAnswered, QuestionAsked, RunApproved, RunOpened, TaskCancelled } from "./events.ts"
import { question, run, task } from "./things.ts"

/** A software factory: people plan tasks, agents build them, other agents check the work. */
export const factory = app({
  name: "factory",
  things: { task, run, question },
  when: [
    on(RunOpened, task.spend),
    on(RunApproved, task.finish),
    on(QuestionAsked, run.pause),
    on(QuestionAnswered, run.resume),
    onEach(TaskCancelled, run.stop),
  ],
})
