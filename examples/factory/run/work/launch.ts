import { noAnswer, refused, worked, type Work } from "typebound"
import type { launch as plan } from "../outside/launch.ts"

type Sandboxes = {
  start: (key: string, task: string) => Promise<{ id: string } | { full: true }>
  find: (key: string) => Promise<{ id: string } | null>
}

/** Talk to whichever service runs your sandboxes. The key is the same every time it is asked. */
export const launch = (sandboxes: Sandboxes): Work<typeof plan> => ({
  async send({ sends, key }) {
    const started = await sandboxes.start(key, sends.task)
    return "full" in started ? refused("No sandbox is free") : worked({ sandbox: started.id })
  },

  async look({ key }) {
    const found = await sandboxes.find(key)
    return found ? worked({ sandbox: found.id }) : noAnswer()
  },
})
