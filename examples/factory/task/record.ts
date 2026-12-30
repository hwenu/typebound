import { integer, logged, optional, record, text, time } from "typebound"

export const Task = record("task", {
  title: text,
  /** The most this task may cost, in cents. */
  budget: logged(integer),
  spent: logged(integer),
  finishedAt: optional(time),
})
