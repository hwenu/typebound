import { create, id, text } from "typebound"
import { worker } from "../../roles.ts"
import { QuestionAsked } from "../events.ts"
import { Question } from "../record.ts"

export const ask = create(Question, {
  does: "Ask a person to decide something. The run waits until they do.",
  who: worker,
  input: { run: id("run"), asks: text },
  sets: { run: "input", asks: "input", askedBy: "actor" },
  emits: QuestionAsked,
})
