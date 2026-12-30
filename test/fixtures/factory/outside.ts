import { logged, minutes, outside, text } from "typebound"
import { RunOpened } from "./events.ts"
import { begin, fail, lose } from "./operations.ts"
import { Run } from "./records.ts"

export const launch = outside(Run, {
  does: "Start a sandbox for the worker.",
  after: RunOpened,
  sends: ["task", "worker"],
  gives: { sandbox: logged(text) },
  within: minutes(10),
  ifUnsure: "look",
  worked: begin,
  refused: fail,
  noAnswer: lose,
})
