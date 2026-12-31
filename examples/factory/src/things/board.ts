import {
  choice,
  create,
  error,
  event,
  fixed,
  integer,
  list,
  machine,
  operation,
  person,
  read,
  record,
  system,
  text,
  thing,
  type Asking,
} from "typebound"
import { host, owner } from "./people.ts"

/** What you can ask to be told about. */
export const news = choice("stuck", "approval", "merged")

export const Board = record("board", {
  name: text,
  goal: text,
  manager: person,
  tellMe: list(news),
  /** The most times this board may start a builder or a reviewer. Each start can cost money. */
  limit: integer,
  started: integer,
})
export const BoardOpened = event("BoardOpened", Board)
export const BoardConfigured = event("BoardConfigured", Board)
export const BoardClosed = event("BoardClosed", Board)

export const LimitReached = error("LimitReached", { limit: integer })
export const atLimit = ({ board }: Asking<typeof Board>) => board.started >= board.limit && { limit: board.limit }

/** Set off by whatever a manager adds, so nobody can add to a board they don't run. */
export const add = operation(Board, {
  does: "Something was added to it.",
  who: system.namedIn("manager"),
  emits: event("BoardChanged", Board),
})

export const count = operation(Board, {
  does: "Count one more agent started.",
  who: system,
  refuse: [LimitReached.when(atLimit)],
  sets: { started: "work" },
  emits: event("AgentCounted", Board),
})

const settings = { tellMe: list(news), limit: integer }

export const board = thing(Board, {
  states: machine({
    new: { open: "open" },
    open: { add: "open", count: "open", configure: "open", close: "closed" },
    closed: {},
  }),
  operations: {
    open: create(Board, {
      does: "Start a board with a goal and a manager.",
      who: owner,
      input: { name: text, goal: text, manager: person, ...settings },
      sets: {
        name: "input",
        goal: "input",
        manager: "input",
        tellMe: "input",
        limit: "input",
        started: fixed(0),
      },
      emits: BoardOpened,
    }),
    add,
    count,
    configure: operation(Board, {
      does: "Change what you're told about, and how often agents may be started.",
      who: owner,
      input: settings,
      sets: { tellMe: "input", limit: "input" },
      emits: BoardConfigured,
    }),
    close: operation(Board, {
      does: "Close it, and stop every change that isn't being merged.",
      who: owner,
      emits: BoardClosed,
    }),
  },
  reads: {
    all: read(Board, {
      does: "Every board.",
      who: owner,
      where: {},
      shows: ["name", "goal", "manager", "tellMe", "limit", "started"],
    }),
    show: read(Board, {
      does: "Look at one board.",
      who: [owner, host],
      shows: ["name", "goal", "manager", "tellMe", "limit", "started"],
    }),
  },
})
