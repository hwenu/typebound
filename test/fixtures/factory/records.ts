import { id, integer, list, logged, optional, person, record, text, time } from "typebound"

export const Task = record("task", {
  title: text,
  /** The most this task may cost, in cents. */
  budget: logged(integer),
  spent: logged(integer),
  finishedAt: optional(time),
})

export const Run = record("run", {
  task: id("task"),
  worker: person,
  cost: logged(integer),
  sandbox: optional(text),
  files: optional(list(text)),
  reviewer: optional(person),
  /** Why it stopped, if it did. */
  why: optional(text),
})

export const Question = record("question", {
  run: id("run"),
  asks: text,
  askedBy: person,
  answer: optional(text),
})
