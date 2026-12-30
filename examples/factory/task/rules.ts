import type { Asking } from "typebound"
import type { Task } from "./record.ts"

type Spending = Asking<typeof Task, { readonly cost: number }>

export const overBudget = ({ task, input }: Spending) =>
  task.spent + input.cost > task.budget && { budget: task.budget, spent: task.spent }
