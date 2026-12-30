import { integer, operation, system } from "typebound"
import { BudgetSpent } from "../errors.ts"
import { TaskCharged } from "../events.ts"
import { Task } from "../record.ts"
import { overBudget } from "../rules.ts"

export const spend = operation(Task, {
  does: "Set money aside for a run.",
  who: system,
  input: { cost: integer },
  refuse: [BudgetSpent.when(overBudget)],
  sets: { spent: "work" },
  emits: TaskCharged,
})
