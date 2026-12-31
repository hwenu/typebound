import { createModels } from "@earendil-works/pi-ai/models"
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"
import { http } from "typebound/http"
import { listener } from "typebound/node"
import type { WideEvent } from "typebound/signals"
import { demoBoard, demoRepository } from "./demo.ts"
import { openFactory } from "./factory.ts"
import { scripted } from "./script.ts"
import type { Brain } from "./work/conversations.ts"

const {
  FACTORY_REPO,
  FACTORY_BRANCH = "main",
  FACTORY_CHECKS = "npm test",
  FACTORY_MODEL,
  PORT = "4317",
} = process.env
if (FACTORY_REPO && !FACTORY_MODEL) throw new Error("Set FACTORY_MODEL too. The script only knows the demo.")

const dir = join(import.meta.dirname, "../.state", FACTORY_REPO ? "yours" : "demo")
mkdirSync(dir, { recursive: true, mode: 0o700 })

/** Such as anthropic/<model> or openai/<model>. The provider reads its own key. */
function realModel(name: string): Brain {
  const [provider = "", ...rest] = name.split("/")
  const models = createModels()
  models.setProvider(anthropicProvider())
  models.setProvider(openaiProvider())
  return { models, provider, modelId: rest.join("/") }
}

/** One line for everything that happens, and for everything that is refused. */
function show({ kind, name, who, roles, from, to, outcome, group, repeat }: WideEvent) {
  // An agent that stops after handing its work in changes nothing, so there is nothing to show.
  const isLate = kind === "outside" && group === "outside" && outcome === "worked"
  if (kind === "read" || repeat || isLate) return
  const moved = from === to || !to ? (from ?? "") : `${from} → ${to}`
  const by = roles[0] ?? who
  console.log(`${by.padEnd(9)} ${name.padEnd(22)} ${group === "done" ? moved : `${outcome} ${moved}`}`)
}

const { live } = await openFactory({
  dir,
  from: FACTORY_REPO ?? demoRepository(dir),
  branch: FACTORY_BRANCH,
  checks: FACTORY_CHECKS,
  brain: FACTORY_MODEL ? () => realModel(FACTORY_MODEL) : scripted,
  tell: (text) => console.log(`\n  ✉ ${text}\n`),
  telemetry: [{ event: show }],
})

const keyFile = join(import.meta.dirname, "../.state/owner-key")
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(24).toString("hex"), { mode: 0o600 })
const ownerKey = `Bearer ${readFileSync(keyFile, "utf8")}`
const you = { id: "you", roles: ["owner"] }
const handle = http(live, { who: (request) => (request.headers.get("authorization") === ownerKey ? you : null) })

createServer(listener(handle)).listen(Number(PORT), "127.0.0.1", async () => {
  console.log(`The factory is running. Talk to it with: node examples/factory/src/you.ts\n`)
  // Several at once, so one busy agent never holds up the others.
  for (let worker = 0; worker < 4; worker++) live.keepGoing(250)
  if (!FACTORY_REPO) await live.as(you).board.open(demoBoard, { request: "demo" })
})
