import { app, seconds, thing } from "typebound"
import { factory, Run, run } from "./factory/app.ts"

/** The factory, with a deadline short enough to wait for. */
export const quick = app({
  ...factory,
  things: {
    ...factory.things,
    run: thing(Run, { ...run.about, timeouts: { working: [seconds(8), run.giveUp] } }),
  },
})
