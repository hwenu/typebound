import { id, integer, read } from "typebound"
import { Question, Run, Task } from "./records.ts"
import { manager, reviewer, worker } from "./roles.ts"

export const show = read(Task, { does: "Look at one task.", who: manager, shows: ["title", "budget", "spent"] })

export const cost = read(Run, {
  does: "What a task has cost so far, and over how many tries.",
  who: manager,
  input: { task: id("task") },
  gives: { cents: integer, tries: integer },
})

export const mine = read(Run, {
  does: "The runs that are yours to do.",
  who: worker,
  where: { state: ["working", "waiting"], worker: "actor" },
  shows: ["task", "sandbox"],
})

export const queue = read(Run, {
  does: "The runs waiting to be checked.",
  who: reviewer,
  where: { state: "checking" },
  shows: ["task", "worker", "files"],
})

export const waiting = read(Question, {
  does: "The questions that need an answer.",
  who: manager,
  where: { state: "open" },
  shows: ["run", "asks", "askedBy"],
})
