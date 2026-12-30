import { list, operation, text } from "typebound"
import { worker } from "../../roles.ts"
import { NoFiles } from "../errors.ts"
import { RunSubmitted } from "../events.ts"
import { Run } from "../record.ts"
import { nothingToCheck } from "../rules.ts"

export const submit = operation(Run, {
  does: "Hand in the finished files.",
  who: worker.namedIn("worker"),
  input: { files: list(text) },
  refuse: [NoFiles.when(nothingToCheck)],
  sets: { files: "input", fingerprint: "work" },
  emits: RunSubmitted,
})
