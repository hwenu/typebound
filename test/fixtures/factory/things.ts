import { hours, thing } from "typebound"
import { ask, open, plan } from "./creates.ts"
import { questionStates, runStates, taskStates } from "./machines.ts"
import {
  approve,
  begin,
  cancel,
  fail,
  finish,
  giveUp,
  lose,
  pause,
  reject,
  reply,
  resume,
  spend,
  stop,
  submit,
} from "./operations.ts"
import { launch } from "./outside.ts"
import { cost, mine, queue, show, waiting } from "./reads.ts"
import { Question, Run, Task } from "./records.ts"

export const task = thing(Task, {
  states: taskStates,
  operations: { plan, spend, finish, cancel },
  reads: { show },
})

export const run = thing(Run, {
  states: runStates,
  operations: { open, begin, fail, lose, submit, pause, resume, approve, reject, giveUp, stop },
  outside: { launch },
  timeouts: { working: [hours(2), giveUp] },
  reads: { queue, mine, cost },
})

export const question = thing(Question, {
  states: questionStates,
  operations: { ask, reply },
  reads: { waiting },
})
