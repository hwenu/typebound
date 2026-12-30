import { app, on, onEach } from "typebound"
import { QuestionAnswered, QuestionAsked } from "./question/events.ts"
import { question } from "./question/question.ts"
import { RunApproved, RunOpened } from "./run/events.ts"
import { run } from "./run/run.ts"
import { TaskCancelled } from "./task/events.ts"
import { task } from "./task/task.ts"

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
