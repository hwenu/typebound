import {
  create,
  error,
  event,
  fixed,
  hours,
  id,
  machine,
  minutes,
  operation,
  optional,
  outside,
  person,
  read,
  record,
  system,
  text,
  thing,
  type Asking,
} from "typebound"
import { builder, host, manager, owner, reviewer } from "./people.ts"

export const Change = record("change", {
  board: id("board"),
  manager: person,
  title: text,
  plan: text,
  builder: optional(person),
  reviewer: optional(person),
  commit: optional(text),
  approver: optional(person),
  /** The last thing somebody said about it. */
  note: optional(text),
  /** The last thing that went wrong. */
  why: optional(text),
})

const says = <const T extends string>(tag: T) => event(tag, Change, ["board"])
export const ChangePlanned = says("ChangePlanned")
export const BuilderWanted = says("BuilderWanted")
export const ReviewerWanted = says("ReviewerWanted")
export const ChecksWanted = says("ChecksWanted")
export const ChecksPassed = says("ChecksPassed")
export const ChangeBlocked = says("ChangeBlocked")
export const ReviewStopped = says("ReviewStopped")
export const ChangeEndorsed = says("ChangeEndorsed")
export const ChangeApproved = says("ChangeApproved")
export const ChangeMerged = says("ChangeMerged")

export const WroteIt = error("WroteIt", { builder: person })
export const reviewerWroteIt = ({ change, input }: Asking<typeof Change, { readonly reviewer: string }>) =>
  change.builder === input.reviewer && { builder: input.reviewer }

// Every way a change can stop. The manager hears about each one, with the reason.

const stopped = (does: string) =>
  operation(Change, { does, who: system, sets: { why: fixed(does) }, emits: ChangeBlocked })
const failed = (does: string) =>
  operation(Change, { does, who: system, input: { why: text }, sets: { why: "input" }, emits: ChangeBlocked })
const unreviewed = (does: string) =>
  operation(Change, { does, who: system, sets: { why: fixed(does) }, emits: ReviewStopped })

const builderStopped = stopped("The builder stopped without handing anything in.")
const builderFailed = failed("The builder could not work.")
const builderLost = stopped("Nobody heard from the builder.")
const reviewerStopped = unreviewed("The reviewer stopped without an answer.")
const reviewerFailed = operation(Change, {
  does: "The reviewer could not work.",
  who: system,
  input: { why: text },
  sets: { why: "input" },
  emits: ReviewStopped,
})
const reviewerLost = unreviewed("Nobody heard from the reviewer.")
const checksFailed = failed("The checks found a problem.")
const checksLost = stopped("The checks never finished.")
const mergeFailed = failed("It could not be merged.")
const mergeLost = stopped("Nobody knows whether it was merged. Look before you try again.")

const passed = operation(Change, { does: "The checks are green.", who: system, emits: ChecksPassed })
const merged = operation(Change, { does: "It is on main.", who: system, emits: ChangeMerged })
export const cancel = operation(Change, {
  does: "Its board was closed.",
  who: system,
  emits: says("ChangeCancelled"),
})

const theBuilder = builder.namedIn("builder")
const theReviewer = reviewer.namedIn("reviewer")
const theManager = manager.namedIn("manager")

export const wakeBuilder = outside(Change, {
  does: "Wake the builder, and wait until it stops.",
  after: BuilderWanted,
  sends: ["board", "title", "plan", "note", "why", "builder"],
  within: minutes(1),
  // Asking again joins the conversation that is already going. It never starts a second one.
  ifUnsure: "send again",
  worked: builderStopped,
  refused: builderFailed,
  noAnswer: builderLost,
})

export const wakeReviewer = outside(Change, {
  does: "Wake the reviewer, and wait until it stops.",
  after: ReviewerWanted,
  sends: ["board", "title", "plan", "commit", "reviewer"],
  within: minutes(1),
  ifUnsure: "send again",
  worked: reviewerStopped,
  refused: reviewerFailed,
  noAnswer: reviewerLost,
})

export const checks = outside(Change, {
  does: "Run the checks on the commit.",
  after: ChecksWanted,
  sends: ["commit"],
  within: minutes(10),
  // Checking the same commit twice does no harm.
  ifUnsure: "send again",
  worked: passed,
  refused: checksFailed,
  noAnswer: checksLost,
})

export const merge = outside(Change, {
  does: "Put the commit on main.",
  after: ChangeApproved,
  sends: ["commit"],
  within: minutes(2),
  ifUnsure: "look",
  worked: merged,
  refused: mergeFailed,
  noAnswer: mergeLost,
})

export const change = thing(Change, {
  states: machine({
    new: { plan: "todo" },
    todo: { assign: "building", replan: "todo", cancel: "cancelled" },
    building: {
      update: "building",
      handBack: "checking",
      block: "blocked",
      builderStopped: "blocked",
      builderFailed: "blocked",
      builderLost: "blocked",
      cancel: "cancelled",
    },
    // There is one way out of here towards main, and only the checks can take it.
    checking: { passed: "review", checksFailed: "blocked", checksLost: "blocked", cancel: "cancelled" },
    review: { askReview: "reviewing", cancel: "cancelled" },
    reviewing: {
      endorse: "yours",
      sendBack: "building",
      reviewerStopped: "review",
      reviewerFailed: "review",
      reviewerLost: "review",
      cancel: "cancelled",
    },
    yours: { approve: "merging", sendBack: "building", cancel: "cancelled" },
    merging: { merged: "merged", mergeFailed: "blocked", mergeLost: "blocked" },
    blocked: { assign: "building", replan: "todo", recheck: "checking", cancel: "cancelled" },
    merged: {},
    cancelled: {},
  }),
  operations: {
    plan: create(Change, {
      does: "Put a change on the board, with a plan for whoever builds it.",
      who: manager,
      input: { board: id("board"), title: text, plan: text },
      sets: { board: "input", manager: "actor", title: "input", plan: "input" },
      emits: ChangePlanned,
    }),
    replan: operation(Change, {
      does: "The plan was wrong. Write a better one, then assign it again.",
      who: theManager,
      input: { plan: text },
      sets: { plan: "input" },
      emits: says("ChangeReplanned"),
    }),
    assign: operation(Change, {
      does: "Give it to one of your agents to build.",
      who: theManager,
      input: { builder: person, note: text },
      sets: { builder: "input", note: "input" },
      emits: BuilderWanted,
    }),
    update: operation(Change, {
      does: "Say how it's going.",
      who: theBuilder,
      input: { note: text },
      sets: { note: "input" },
      emits: says("ChangeUpdated"),
    }),
    block: operation(Change, {
      does: "Say what you're stuck on, or what is wrong with the plan. Your manager takes it from there.",
      who: theBuilder,
      input: { why: text },
      sets: { why: "input" },
      emits: ChangeBlocked,
    }),
    handBack: operation(Change, {
      does: "Hand in your commit. The checks start straight away.",
      who: theBuilder,
      input: { commit: text },
      sets: { commit: "input" },
      emits: ChecksWanted,
    }),
    recheck: operation(Change, {
      does: "Run the checks again on the last commit.",
      who: [theManager, owner],
      emits: ChecksWanted,
    }),
    askReview: operation(Change, {
      does: "Ask one of your agents to review it. Not the one who built it.",
      who: theManager,
      input: { reviewer: person },
      refuse: [WroteIt.when(reviewerWroteIt)],
      sets: { reviewer: "input" },
      emits: ReviewerWanted,
    }),
    endorse: operation(Change, {
      does: "Say it does what the plan asks. It goes to the owner next.",
      who: theReviewer,
      input: { note: text },
      sets: { note: "input" },
      emits: ChangeEndorsed,
    }),
    sendBack: operation(Change, {
      does: "Send it back to be built again, and say why.",
      who: [theReviewer, owner],
      input: { why: text },
      sets: { why: "input" },
      emits: BuilderWanted,
    }),
    approve: operation(Change, {
      does: "Let it onto main.",
      who: owner,
      sets: { approver: "actor" },
      emits: ChangeApproved,
    }),
    builderStopped,
    builderFailed,
    builderLost,
    reviewerStopped,
    reviewerFailed,
    reviewerLost,
    passed,
    checksFailed,
    checksLost,
    merged,
    mergeFailed,
    mergeLost,
    cancel,
  },
  outside: { wakeBuilder, wakeReviewer, checks, merge },
  timeouts: { building: [hours(2), builderLost], reviewing: [hours(1), reviewerLost] },
  reads: {
    list: read(Change, {
      does: "The changes on one board.",
      who: owner,
      input: { board: id("board") },
      where: { board: "input" },
      shows: ["title", "builder", "reviewer", "commit", "note", "why"],
    }),
    mine: read(Change, {
      does: "The changes on a board you run.",
      who: manager,
      input: { board: id("board") },
      where: { board: "input", manager: "actor" },
      shows: ["title", "plan", "builder", "reviewer", "commit", "note", "why"],
    }),
    forYou: read(Change, {
      does: "What needs your yes.",
      who: owner,
      where: { state: "yours" },
      shows: ["board", "title", "plan", "commit", "note"],
    }),
    show: read(Change, {
      does: "Look at one change.",
      who: [owner, host],
      shows: ["board", "title", "plan", "builder", "reviewer", "commit", "note", "why"],
    }),
  },
})
