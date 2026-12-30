import { error, integer } from "typebound"

export const BudgetSpent = error("BudgetSpent", { budget: integer, spent: integer })
