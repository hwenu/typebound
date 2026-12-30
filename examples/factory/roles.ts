import { role } from "typebound"

/** Decides what gets built and what it may cost. A person. */
export const manager = role("manager")
/** Does the work, one run at a time. */
export const worker = role("worker", { agent: true })
/** Checks work it didn't write. */
export const reviewer = role("reviewer", { agent: true })
