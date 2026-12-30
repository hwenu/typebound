import { fixed, integer, list, operation, system, text } from "typebound"
import { BudgetSpent, NoFiles, WroteIt } from "./errors.ts"
import {
  QuestionAnswered,
  RunApproved,
  RunBegan,
  RunFailed,
  RunLost,
  RunPaused,
  RunRejected,
  RunResumed,
  RunStopped,
  RunSubmitted,
  TaskCancelled,
  TaskCharged,
  TaskFinished,
} from "./events.ts"
import { Question, Run, Task } from "./records.ts"
import { manager, reviewer, worker } from "./roles.ts"
import { nothingToCheck, overBudget, reviewerWroteIt } from "./rules.ts"

export const cancel = operation(Task, {
  does: "Stop building this. Every run still going is stopped too.",
  who: manager,
  emits: TaskCancelled,
})

export const finish = operation(Task, {
  does: "Close the task.",
  who: system,
  sets: { finishedAt: "now" },
  emits: TaskFinished,
})

export const spend = operation(Task, {
  does: "Set money aside for a run.",
  who: system,
  input: { cost: integer },
  refuse: [BudgetSpent.when(overBudget)],
  sets: { spent: "work" },
  emits: TaskCharged,
})

export const approve = operation(Run, {
  does: "Accept the work.",
  who: reviewer,
  refuse: [WroteIt.when(reviewerWroteIt)],
  sets: { reviewer: "actor" },
  emits: RunApproved,
})

export const begin = operation(Run, {
  does: "The sandbox is up.",
  who: system,
  input: { sandbox: text },
  sets: { sandbox: "input" },
  emits: RunBegan,
})

export const fail = operation(Run, {
  does: "The sandbox was refused.",
  who: system,
  input: { why: text },
  sets: { why: "input" },
  emits: RunFailed,
})

export const giveUp = operation(Run, {
  does: "The worker ran out of time.",
  who: system,
  sets: { why: fixed("Ran out of time") },
  emits: RunFailed,
})

export const lose = operation(Run, {
  does: "The sandbox never answered. Nothing is sent twice.",
  who: system,
  emits: RunLost,
})

export const pause = operation(Run, {
  does: "Wait for a person to answer the worker's question.",
  who: system.namedIn("worker"),
  emits: RunPaused,
})

export const reject = operation(Run, {
  does: "Send it back to be done again.",
  who: reviewer,
  emits: RunRejected,
})

export const resume = operation(Run, {
  does: "Carry on, now the question is answered.",
  who: system,
  emits: RunResumed,
})

export const stop = operation(Run, {
  does: "Stop, because the task was cancelled.",
  who: system,
  emits: RunStopped,
})

export const submit = operation(Run, {
  does: "Hand in the finished files.",
  who: worker.namedIn("worker"),
  input: { files: list(text) },
  refuse: [NoFiles.when(nothingToCheck)],
  sets: { files: "input" },
  emits: RunSubmitted,
})

export const reply = operation(Question, {
  does: "Answer the question, so the run can carry on.",
  who: manager,
  input: { answer: text },
  sets: { answer: "input" },
  emits: QuestionAnswered,
})
