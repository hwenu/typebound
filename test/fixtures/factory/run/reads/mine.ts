import { read } from "typebound"
import { worker } from "../../roles.ts"
import { Run } from "../record.ts"

export const mine = read(Run, {
  does: "The runs that are yours to do.",
  who: worker,
  where: { state: ["working", "waiting"], worker: "actor" },
  shows: ["task", "sandbox"],
})
