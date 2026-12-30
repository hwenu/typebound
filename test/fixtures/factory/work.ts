import { noAnswer, refused, type Work, worked } from "typebound"
import type { spend as spendPlan } from "./operations.ts"
import type { launch as launchPlan } from "./outside.ts"
import type { cost as costPlan } from "./reads.ts"
import { Run } from "./records.ts"

export const spend: Work<typeof spendPlan> = ({ task, input }) => ({ spent: task.spent + input.cost })

export const cost: Work<typeof costPlan> = async ({ input, find }) => {
  const runs = await find(Run, { task: input.task })
  return { cents: runs.reduce((total, run) => total + run.cost, 0), tries: runs.length }
}

type Sandboxes = {
  start: (key: string, task: string) => Promise<{ id: string } | { full: true }>
  find: (key: string) => Promise<{ id: string } | null>
}

/** Talk to whichever service runs your sandboxes. The key is the same every time it is asked. */
export const launch = (sandboxes: Sandboxes): Work<typeof launchPlan> => ({
  async send({ sends, key }) {
    const started = await sandboxes.start(key, sends.task)
    return "full" in started ? refused("No sandbox is free") : worked({ sandbox: started.id })
  },

  async look({ key }) {
    const found = await sandboxes.find(key)
    return found ? worked({ sandbox: found.id }) : noAnswer()
  },
})
