import { createServer } from "node:http"
import { mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { openBoard } from "./modules/board/service.ts"
import { crew, recipes } from "./modules/crew/service.ts"
import { openProject } from "./modules/project/service.ts"

const port = Number(process.env.PORT || 4317)
const origin = "http://127.0.0.1:" + port
const dir = join(import.meta.dirname, "../.state")
const ui = join(import.meta.dirname, "modules/workspace/internal")
mkdirSync(dir, { recursive: true, mode: 0o700 })
const board = openBoard(join(dir, "board.sqlite"))
const model = process.env.FACTORY_MODEL
if (model && !process.env.OPENAI_API_KEY) throw new Error("Set OPENAI_API_KEY for live mode.")
const advance = crew(board, openProject(ui), dir, model)
const errors = new Map<string, string>()
const busy = new Set<string>()
async function drive(id: string) {
  if (busy.has(id)) return
  busy.add(id)
  try {
    for (;;) {
      const job = await board.get(id)
      if (!pending(job.state)) break
      await advance(job)
    }
  } catch (error) {
    errors.set(id, error instanceof Error ? error.message : "Unable to advance.")
  } finally {
    busy.delete(id)
  }
}
const files = new Map([
  ["/", "index.html"],
  ["/chat.js", "chat.js"],
  ["/composer.js", "composer.js"],
  ["/style.css", "style.css"],
])
const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store")
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  )
  res.setHeader("Content-Type", "application/json")
  function fail(message: string) {
    res.writeHead(400)
    res.end(JSON.stringify({ error: message }))
  }
  if (req.headers.host !== "127.0.0.1:" + port) return fail("Local requests only.")
  try {
    const url = req.url || "/"
    const file = files.get(url)
    if (req.method === "GET" && file) {
      res.setHeader(
        "Content-Type",
        (file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html") +
          "; charset=utf-8",
      )
      res.end(readFileSync(join(ui, file)))
      return
    }
    if (req.method === "GET" && url === "/jobs") {
      const jobs = await board.list()
      res.end(
        JSON.stringify({
          jobs: jobs.map((j) => ({ ...j, error: errors.get(j.id) })),
          recipes: Object.keys(recipes),
          model: model || null,
        }),
      )
      return
    }
    if (
      req.method !== "POST" ||
      url !== "/jobs" ||
      req.headers.origin !== origin ||
      req.headers["content-type"] !== "application/json"
    )
      return fail("Invalid request.")
    let body = ""
    req.setEncoding("utf8")
    for await (const part of req) {
      body += part
      if (body.length > 8000) return fail("Request too long.")
    }
    const { action, id, brief } = JSON.parse(body)
    if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) return fail("Invalid identifier.")
    if (action === "plan") {
      if (
        typeof brief !== "string" ||
        !brief.trim() ||
        brief.length > 2000 ||
        (!model && !Object.hasOwn(recipes, brief))
      )
        return fail("Pick a local recipe or configure a live model.")
      const job = await board.lead.plan({ brief }, { request: id })
      if (!job.ok) return fail(job.error.tag)
      void drive(job.id)
      res.end(JSON.stringify({ id: job.id }))
      return
    }
    if (action !== "approve" && action !== "cancel") return fail("Unknown decision.")
    const result = action === "approve" ? await board.owner.approve(id) : await board.owner.cancel(id)
    if (!result.ok) return fail(result.error.tag)
    errors.delete(id)
    if (action === "approve") void drive(id)
    res.end(JSON.stringify({ id }))
  } catch {
    fail("Could not complete the request. Refresh to check the board.")
  }
})
server.listen(port, "127.0.0.1", async () => {
  console.log("AG Chat running at " + origin)
  for (const job of await board.list()) if (pending(job.state)) void drive(job.id)
})

function pending(state: string) {
  return ["inspect", "build", "check", "approved"].includes(state)
}
