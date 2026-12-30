import type { Asking } from "typebound"
import type { Run } from "./record.ts"

type Handing = Asking<typeof Run, { readonly files: readonly string[] }>

export const reviewerWroteIt = ({ run, actor }: Asking<typeof Run>) =>
  run.worker === actor.id && { worker: run.worker }
export const nothingToCheck = ({ input }: Handing) => input.files.length === 0 && {}
