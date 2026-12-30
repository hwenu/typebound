import { event } from "typebound"
import { Run } from "./record.ts"

export const RunOpened = event("RunOpened", Run, ["task", "cost"])
export const RunBegan = event("RunBegan", Run)
export const RunSubmitted = event("RunSubmitted", Run)
export const RunPaused = event("RunPaused", Run)
export const RunResumed = event("RunResumed", Run)
export const RunApproved = event("RunApproved", Run, ["task"])
export const RunRejected = event("RunRejected", Run)
export const RunFailed = event("RunFailed", Run)
export const RunLost = event("RunLost", Run)
export const RunStopped = event("RunStopped", Run)
