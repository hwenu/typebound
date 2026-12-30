import { operation } from "typebound"
import { reviewer } from "../../roles.ts"
import { WroteIt } from "../errors.ts"
import { RunApproved } from "../events.ts"
import { Run } from "../record.ts"
import { reviewerWroteIt } from "../rules.ts"

export const approve = operation(Run, {
  does: "Accept the work.",
  who: reviewer,
  refuse: [WroteIt.when(reviewerWroteIt)],
  sets: { reviewer: "actor" },
  emits: RunApproved,
})
