import { app, seconds, thing } from "typebound"
import { factory } from "./factory/factory.ts"
import { Run } from "./factory/run/record.ts"
import { run } from "./factory/run/run.ts"

/** The factory, with a deadline short enough to wait for. */
export const quick = app({
  ...factory,
  things: {
    ...factory.things,
    run: thing(Run, { ...run.about, timeouts: { working: [seconds(8), run.giveUp] } }),
  },
})
