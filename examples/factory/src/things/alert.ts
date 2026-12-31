import {
  create,
  event,
  fixed,
  id,
  machine,
  minutes,
  operation,
  optional,
  outside,
  read,
  record,
  system,
  text,
  thing,
} from "typebound"
import { news } from "./board.ts"
import { owner } from "./people.ts"

/** Something you may want to hear about. The board's settings decide whether it is sent. */
export const Alert = record("alert", {
  board: id("board"),
  change: optional(id("change")),
  about: news,
  why: optional(text),
})
const AlertRaised = event("AlertRaised", Alert)

const told = operation(Alert, {
  does: "The owner has been told.",
  who: system,
  emits: event("AlertTold", Alert),
})
const untold = operation(Alert, {
  does: "It wasn't sent.",
  who: system,
  input: { why: text },
  sets: { why: "input" },
  emits: event("AlertUntold", Alert),
})
const lost = operation(Alert, {
  does: "Nobody knows whether it arrived.",
  who: system,
  emits: event("AlertLost", Alert),
})

const tell = (about: "stuck" | "approval" | "merged") =>
  create(Alert, {
    does: `Tell the owner: ${about}.`,
    who: system,
    input: { board: id("board"), change: optional(id("change")) },
    sets: { board: "input", change: "input", about: fixed(about) },
    emits: AlertRaised,
  })
export const stuck = tell("stuck")
export const approval = tell("approval")
export const landed = tell("merged")

export const tellOwner = outside(Alert, {
  does: "Send the owner a message.",
  after: AlertRaised,
  sends: ["board", "change", "about"],
  within: minutes(1),
  // Hearing something twice is better than never hearing it.
  ifUnsure: "send again",
  worked: told,
  refused: untold,
  noAnswer: lost,
})

export const alert = thing(Alert, {
  states: machine({
    new: { stuck: "sending", approval: "sending", landed: "sending" },
    sending: { told: "told", untold: "untold", lost: "untold" },
    told: {},
    untold: {},
  }),
  operations: { stuck, approval, landed, told, untold, lost },
  outside: { tellOwner },
  reads: {
    all: read(Alert, {
      does: "What you were told, and what you weren't.",
      who: owner,
      where: {},
      shows: ["board", "change", "about", "why"],
    }),
  },
})
