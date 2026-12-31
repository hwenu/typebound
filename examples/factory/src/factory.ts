import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { start, type Live } from "typebound"
import type { Sink } from "typebound/signals"
import { sqlite } from "typebound/sqlite"
import { factory } from "./app.ts"
import { openConversations, type Brain } from "./work/conversations.ts"
import { openRepository } from "./work/repository.ts"
import { workFor } from "./work/work.ts"

type Settings = {
  /** Where everything is kept. Open the same folder again and it carries on. */
  readonly dir: string
  /** The repository to work on, and the branch that approved changes land on. */
  readonly from: string
  readonly branch: string
  readonly checks: string
  readonly brain: () => Brain
  readonly tell: (text: string) => Promise<void> | void
  readonly telemetry?: readonly Sink[]
}

export async function openFactory({ dir, from, branch, checks, brain, tell, telemetry = [] }: Settings) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const conversations = openConversations(dir, brain)
  const repository = await openRepository(from, branch, dir)
  const live: Live<typeof factory> = start(factory, {
    store: sqlite(factory, join(dir, "factory.db")),
    work: workFor({ live: () => live, conversations, repository, checks, tell }),
    telemetry,
  })
  return { live, close: conversations.close }
}
