import { id, optional, person, record, text } from "typebound"

export const Question = record("question", {
  run: id("run"),
  asks: text,
  askedBy: person,
  answer: optional(text),
})
