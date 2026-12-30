import { event } from "typebound"
import { Question } from "./record.ts"

export const QuestionAsked = event("QuestionAsked", Question, ["run"])
export const QuestionAnswered = event("QuestionAnswered", Question, ["run"])
