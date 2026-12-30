import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context"
import { createModels } from "@earendil-works/pi-ai/models"
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"
import { createRegistry, defineExtension, Harness } from "@earendil-works/pi-durable"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { editTool } from "../../../packages/chat/tools.ts"
import type { openBoard } from "../board/service.ts"
import type { Work, Patch } from "../board/types.ts"
import type { openProject } from "../project/service.ts"

const pack = new URL("../../../packages/chat/", import.meta.url)
const instructions = ["prompts/build.md", "skills/edit/SKILL.md"]
  .map((path) => readFileSync(new URL(path, pack), "utf8"))
  .join("\n")
export const recipes = {
  "Add a live word count":
    'const words = input.value.trim().split(/\\s+/).filter(Boolean).length\n    status.textContent = words + (words === 1 ? " word" : " words") + " · Enter to send"',
  "Show characters remaining": 'status.textContent = (input.maxLength - input.value.length) + " characters left"',
  "Show estimated reading time":
    'const words = input.value.trim().split(/\\s+/).filter(Boolean).length\n    status.textContent = Math.ceil(words / 200) + " min read"',
}
function accepted(result: { ok: true } | { ok: false; error: { tag: string } }) {
  if (!result.ok) throw new Error(result.error.tag)
}
export function crew(
  board: ReturnType<typeof openBoard>,
  project: ReturnType<typeof openProject>,
  dir: string,
  modelId?: string,
) {
  async function build(job: Work) {
    const source = job.report
    const models = createModels()
    const registry = createRegistry()
    const tool = editTool(project, async (patch) => {
      if (project.read() !== source) throw new Error("Source changed during this run.")
      accepted(await board.engineer.proposed(job.id, { patch: JSON.stringify(patch) }))
    })
    registry.install(defineExtension({ name: "chat", tools: [tool] }))
    const local = fauxProvider()
    const model = local.getModel()
    if (modelId) models.setProvider(openaiProvider())
    else {
      models.setProvider(local.provider)
      const snippet = Object.entries(recipes).find(([title]) => title === job.brief)?.[1]
      if (!snippet) throw new Error("Choose a local recipe or configure a model.")
      const after =
        "export function enhance(input, status) {\n  function update() {\n    " +
        snippet +
        '\n  }\n  input.addEventListener("input", update)\n  update()\n}\n'
      const before = source.slice(source.indexOf("export function enhance"))
      local.setResponses([
        fauxAssistantMessage(fauxToolCall("propose_edit", { before, after }), { stopReason: "toolUse" }),
      ])
    }
    const harness = await Harness.open(
      await openNodeSqliteStorage(join(dir, job.id + ".sqlite")),
      { models, registry },
      context,
    )
    try {
      const chat = await harness.root(context, {
        agent: {
          model: modelId ? { provider: "openai", modelId } : { provider: model.provider, modelId: model.id },
          instructions,
          maxTurns: 4,
        },
      })
      const input = await chat.submit(
        { type: "input", content: job.brief + "\n\nCurrent composer.js:\n" + source, requestId: job.id },
        context,
      )
      await input.wait(context)
      const current = (await board.list()).find((j) => j.id === job.id)
      if (current?.state === "build")
        throw new Error("No patch was produced. Check model configuration or start another request.")
    } finally {
      await harness.close(context)
    }
  }
  async function advance(job: Work) {
    if (job.state === "inspect") accepted(await board.scout.inspected(job.id, { report: project.read() }))
    if (job.state === "build") await build(job)
    if (job.state === "check") {
      project.check(JSON.parse(job.patch))
      accepted(
        await board.reviewer.verified(job.id, {
          proof: "Source version matched · JavaScript syntax passed · Composer export found",
        }),
      )
    }
    if (job.state === "approved") {
      const patch: Patch = JSON.parse(job.patch)
      accepted(project.apply(patch) ? await board.lead.applied(job.id) : await board.lead.stale(job.id))
    }
  }
  return advance
}
