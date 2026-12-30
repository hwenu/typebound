import { logged, minutes, outside, text } from "typebound"
import { RunOpened } from "../events.ts"
import { begin } from "../operations/begin.ts"
import { fail } from "../operations/fail.ts"
import { lose } from "../operations/lose.ts"
import { Run } from "../record.ts"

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
