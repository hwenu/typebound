import { id, integer, list, logged, optional, person, record, text } from "typebound"

export const Run = record("run", {
  task: id("task"),
  worker: person,
  cost: logged(integer),
  sandbox: optional(text),
  files: optional(list(text)),
  fingerprint: optional(text),
  reviewer: optional(person),
  /** Why it stopped, if it did. */
  why: optional(text),
})
