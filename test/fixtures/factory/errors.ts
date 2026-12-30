import { error, integer, person } from "typebound"

export const BudgetSpent = error("BudgetSpent", { budget: integer, spent: integer })

export const WroteIt = error("WroteIt", { worker: person })
export const NoFiles = error("NoFiles")
