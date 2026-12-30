import { read, thing } from "typebound"
import { manager } from "../roles.ts"
import { ask } from "./operations/ask.ts"
import { reply } from "./operations/reply.ts"
import { Question } from "./record.ts"
import { states } from "./states.ts"

const waiting = read(Question, {
  does: "The questions that need an answer.",
  who: manager,
  where: { state: "open" },
  shows: ["run", "asks", "askedBy"],
})

export const question = thing(Question, {
  states,
  operations: { ask, reply },
  reads: { waiting },
})
