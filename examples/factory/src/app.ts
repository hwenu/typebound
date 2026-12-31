import { app, on, onEach } from "typebound"
import { agent, AgentCreated } from "./things/agent.ts"
import { alert, approval, landed, stuck } from "./things/alert.ts"
import { add, board, BoardClosed, BoardConfigured, BoardOpened, count } from "./things/board.ts"
import {
  BuilderWanted,
  cancel,
  change,
  ChangeBlocked,
  ChangeEndorsed,
  ChangeMerged,
  ChangePlanned,
  ChecksPassed,
  ReviewerWanted,
  ReviewStopped,
} from "./things/change.ts"
import {
  begin,
  blocked,
  configured,
  merged,
  message,
  MessageMissed,
  passed,
  unreviewed,
} from "./things/message.ts"

export const factory = app({
  name: "factory",
  things: { board, agent, change, message, alert },
  when: [
    // Everything comes back to the manager.
    on(BoardOpened, begin),
    on(BoardConfigured, configured),
    on(ChangeBlocked, blocked),
    on(ChecksPassed, passed),
    on(ReviewStopped, unreviewed),
    on(ChangeMerged, merged),

    // What the owner can hear about.
    on(ChangeBlocked, stuck),
    on(MessageMissed, stuck),
    on(ChangeEndorsed, approval),
    on(ChangeMerged, landed),

    // Only a board's own manager can add to it.
    on(AgentCreated, add),
    on(ChangePlanned, add),

    // Every agent that starts is counted against the board's limit.
    on(BuilderWanted, count),
    on(ReviewerWanted, count),

    onEach(BoardClosed, cancel),
  ],
})
