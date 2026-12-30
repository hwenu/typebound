import { operation, text } from "typebound"
import { manager } from "../../roles.ts"
import { QuestionAnswered } from "../events.ts"
import { Question } from "../record.ts"

export const reply = operation(Question, {
  does: "Answer the question, so the run can carry on.",
  who: manager,
  input: { answer: text },
  sets: { answer: "input" },
  emits: QuestionAnswered,
})
