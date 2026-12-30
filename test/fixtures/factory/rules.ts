import type { Asking } from "typebound"
import type { Run, Task } from "./records.ts"

type Spending = Asking<typeof Task, { readonly cost: number }>

export const overBudget = ({ task, input }: Spending) =>
  task.spent + input.cost > task.budget && { budget: task.budget, spent: task.spent }

type Handing = Asking<typeof Run, { readonly files: readonly string[] }>

export const reviewerWroteIt = ({ run, actor }: Asking<typeof Run>) =>
  run.worker === actor.id && { worker: run.worker }
export const nothingToCheck = ({ input }: Handing) => input.files.length === 0 && {}
