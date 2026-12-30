import type { Work } from "typebound"
import type { spend as plan } from "../operations/spend.ts"

export const spend: Work<typeof plan> = ({ task, input }) => ({ spent: task.spent + input.cost })
