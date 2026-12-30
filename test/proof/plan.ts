import { app, seconds, thing } from "typebound"
import { factory } from "./factory/app.ts"
import { Run } from "./factory/records.ts"
import { run } from "./factory/things.ts"

/** The factory, with a deadline short enough to wait for. */
export const quick = app({
  ...factory,
  things: {
    ...factory.things,
    run: thing(Run, { ...run.about, timeouts: { working: [seconds(8), run.giveUp] } }),
  },
})
