import { read } from "typebound"
import { reviewer } from "../../roles.ts"
import { Run } from "../record.ts"

export const queue = read(Run, {
  does: "The runs waiting to be checked.",
  who: reviewer,
  where: { state: "checking" },
  shows: ["task", "worker", "files"],
})
