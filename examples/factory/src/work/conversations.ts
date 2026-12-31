import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context"
import type { Models } from "@earendil-works/pi-ai/models"
import { createRegistry, defineExtension, Harness, type ToolRegistration } from "@earendil-works/pi-durable"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { refused, worked, type Ending } from "typebound"

/** Which model an agent thinks with. */
export type Brain = { readonly models: Models; readonly provider: string; readonly modelId: string }

type Turn = {
  /** The same name is the same conversation, also after a restart. */
  readonly conversation: string
  readonly instructions: string
  readonly tools: ToolRegistration[]
  readonly content: string
  /** The same key is the same question, however often it is asked. */
  readonly key: string
}
export type Conversations = ReturnType<typeof openConversations>

/** Every agent's conversations. Each one is a file that Pi Durable picks up where it stopped. */
export function openConversations(dir: string, brain: () => Brain) {
  const open = new Map<string, Promise<Harness>>()
  mkdirSync(join(dir, "conversations"), { recursive: true })

  async function start({ conversation, instructions, tools }: Turn) {
    const { models, provider, modelId } = brain()
    const registry = createRegistry()
    registry.install(defineExtension({ name: "factory", tools }))
    const storage = await openNodeSqliteStorage(join(dir, "conversations", `${conversation}.sqlite`))
    const harness = await Harness.open(storage, { models, registry }, context)
    const root = await harness.root(context)
    await root.configure({ model: { provider, modelId }, instructions, maxTurns: 40 }, context)
    return harness
  }

  /** Say something to an agent, and wait until it stops. */
  async function take(turn: Turn): Promise<Ending<{}>> {
    const { conversation, content, key } = turn
    const harness = open.get(conversation) ?? start(turn)
    open.set(conversation, harness)
    harness.catch(() => open.delete(conversation))
    const root = await (await harness).root(context)
    const asked = await root.submit({ type: "input", content, requestId: key }, context)
    const end = await asked.wait(context)
    return end.status === "done" ? worked() : refused(`It stopped early: ${end.reason}`)
  }

  async function close() {
    const all = [...open.values()]
    open.clear()
    for (const harness of all) await (await harness).close(context)
  }

  return { take, close }
}
