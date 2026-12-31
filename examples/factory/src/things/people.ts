import { role } from "typebound"

/** You. The only one who can let a change onto main. */
export const owner = role("owner")
/** Runs one board: makes the plan, creates the other agents and hears back about everything. */
export const manager = role("manager", { agent: true })
/** Writes a change. */
export const builder = role("builder", { agent: true })
/** Checks a change somebody else wrote. */
export const reviewer = role("reviewer", { agent: true })
/** The program that wakes the agents. It can look things up, and that's all. */
export const host = role("host")
