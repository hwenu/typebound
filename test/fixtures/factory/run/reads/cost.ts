import { id, integer, read } from "typebound"
import { manager } from "../../roles.ts"
import { Run } from "../record.ts"

export const cost = read(Run, {
  does: "What a task has cost so far, and over how many tries.",
  who: manager,
  input: { task: id("task") },
  gives: { cents: integer, tries: integer },
})
