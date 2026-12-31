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
import { owner } from "./people.ts"

/** One thing the manager has to deal with. Everything that happens on a board turns into one of these. */
export const Message = record("message", { board: id("board"), change: optional(id("change")), note: text })
export const MessageArrived = event("MessageArrived", Message)
export const MessageMissed = event("MessageMissed", Message, ["board"])

const handled = operation(Message, {
  does: "The manager has dealt with it.",
  who: system,
  emits: event("MessageHandled", Message),
})
const miss = operation(Message, {
  does: "The manager never dealt with it.",
  who: system,
  emits: MessageMissed,
})

const aboutBoard = (note: string) =>
  create(Message, {
    does: `Tell the manager: ${note}`,
    who: system,
    input: { board: id("board") },
    sets: { board: "input", note: fixed(note) },
    emits: MessageArrived,
  })
const aboutChange = (note: string) =>
  create(Message, {
    does: `Tell the manager: ${note}`,
    who: system,
    input: { board: id("board"), change: id("change") },
    sets: { board: "input", change: "input", note: fixed(note) },
    emits: MessageArrived,
  })

export const begin = aboutBoard("This board is new. Plan the work.")
export const configured = aboutBoard("The owner changed the board's settings.")
export const blocked = aboutChange("A change is stuck. Read why, then decide what to do.")
export const passed = aboutChange("The checks passed. Ask for a review.")
export const unreviewed = aboutChange("The review didn't finish. Ask again, or ask somebody else.")
export const merged = aboutChange("A change is on main. Decide what comes next.")

export const wakeManager = outside(Message, {
  does: "Wake the manager, and wait until it stops.",
  after: MessageArrived,
  sends: ["board", "change", "note"],
  within: minutes(1),
  ifUnsure: "send again",
  worked: handled,
  refused: miss,
  noAnswer: miss,
})

export const message = thing(Message, {
  states: machine({
    new: {
      write: "waiting",
      begin: "waiting",
      configured: "waiting",
      blocked: "waiting",
      passed: "waiting",
      unreviewed: "waiting",
      merged: "waiting",
    },
    waiting: { handled: "handled", miss: "missed" },
    handled: {},
    missed: {},
  }),
  operations: {
    write: create(Message, {
      does: "Write to a board's manager.",
      who: owner,
      input: { board: id("board"), note: text },
      sets: { board: "input", note: "input" },
      emits: MessageArrived,
    }),
    begin,
    configured,
    blocked,
    passed,
    unreviewed,
    merged,
    handled,
    miss,
  },
  outside: { wakeManager },
  timeouts: { waiting: [minutes(10), miss] },
  reads: {
    missed: read(Message, {
      does: "What the manager never dealt with.",
      who: owner,
      where: { state: "missed" },
      shows: ["board", "change", "note"],
    }),
  },
})
