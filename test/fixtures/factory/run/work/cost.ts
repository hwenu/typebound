import type { Work } from "typebound"
import { Run } from "../record.ts"
import type { cost as plan } from "../reads/cost.ts"

export const cost: Work<typeof plan> = async ({ input, find }) => {
  const runs = await find(Run, { task: input.task })
  return { cents: runs.reduce((total, run) => total + run.cost, 0), tries: runs.length }
}
