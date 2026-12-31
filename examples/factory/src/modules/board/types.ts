export type Stage = "inspect" | "build" | "check"
export type Patch = { before: string; after: string; version: string }
export type Work = { id: string; state: string; brief: string; report: string; patch: string; proof: string }
