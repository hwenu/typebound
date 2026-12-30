import { event } from "typebound"
import { Task } from "./record.ts"

export const TaskPlanned = event("TaskPlanned", Task)
export const TaskCharged = event("TaskCharged", Task)
export const TaskFinished = event("TaskFinished", Task)
export const TaskCancelled = event("TaskCancelled", Task)
