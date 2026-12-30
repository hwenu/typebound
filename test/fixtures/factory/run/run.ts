import { hours, thing } from "typebound"
import { approve } from "./operations/approve.ts"
import { begin } from "./operations/begin.ts"
import { fail } from "./operations/fail.ts"
import { giveUp } from "./operations/giveUp.ts"
import { lose } from "./operations/lose.ts"
import { open } from "./operations/open.ts"
import { pause } from "./operations/pause.ts"
import { reject } from "./operations/reject.ts"
import { resume } from "./operations/resume.ts"
import { stop } from "./operations/stop.ts"
import { submit } from "./operations/submit.ts"
import { launch } from "./outside/launch.ts"
import { cost } from "./reads/cost.ts"
import { mine } from "./reads/mine.ts"
import { queue } from "./reads/queue.ts"
import { Run } from "./record.ts"
import { states } from "./states.ts"

export const run = thing(Run, {
  states,
  operations: { open, begin, fail, lose, submit, pause, resume, approve, reject, giveUp, stop },
  outside: { launch },
  timeouts: { working: [hours(2), giveUp] },
  reads: { queue, mine, cost },
})
