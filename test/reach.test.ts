import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { createServer, type Server } from "node:http"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { match, type Actor } from "typebound"
import { mcp, tools } from "typebound/agents"
import { commandLine } from "typebound/cli"
import { connect, remote } from "typebound/client"
import { http, openapi } from "typebound/http"
import { factory } from "../examples/factory/factory.ts"
import { busy, good, people, refusal, world } from "./support/world.ts"

const keys: Record<string, Actor> = people
const who = (request: Request) => keys[request.headers.get("authorization")?.replace("Bearer ", "") ?? ""] ?? null

/** A real server on a real port, so nothing here is pretend except the database. */
const w = world()
const api = http(w.live, { who })
const agents = mcp(w.live, { who })
let server: Server
let url = ""
let drops = 0
before(async () => {
  server = createServer(async (incoming, outgoing) => {
    const chunks: Buffer[] = []
    for await (const chunk of incoming) chunks.push(chunk)
    const headers = Object.entries(incoming.headers).map(([name, value]): [string, string] => [
      name,
      String(value),
    ])
    const body = chunks.length ? { body: Buffer.concat(chunks) } : {}
    const request = new Request(`${url}${incoming.url}`, { method: incoming.method ?? "GET", headers, ...body })
    const response = await (incoming.url === "/mcp" ? agents : api)(request)
    if (drops > 0) {
      drops -= 1
      outgoing.destroy()
      return
    }
    outgoing.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text())
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const address = server.address()
  url = `http://localhost:${typeof address === "object" ? address?.port : ""}`
})
after(() => server.close())

const sdk = (key: string) => connect<typeof factory>({ url, key })
const post = (path: string, body: unknown, headers = {}) =>
  fetch(url + path, {
    method: "POST",
    headers: { authorization: "Bearer ada", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })

test("the SDK does everything the app does, with the same types", async () => {
  const task = good(await sdk("ada").task.plan({ title: "Add search", budget: 500 })).id
  const run = good(await sdk("ada").run.open({ task, worker: "pi", cost: 200 })).id
  await w.live.tick()
  good(await sdk("pi").run.submit(run, { files: ["a.ts"] }))
  assert.deepEqual(
    good(await sdk("bo").run.queue()).found.map(({ files }) => files),
    [["a.ts"]],
  )
  assert.equal((await sdk("bo").could.run.approve(run)).ok, true)
  const said = match(await sdk("bo").run.approve(run), {
    ok: ({ state }) => state,
    WroteIt: ({ worker }) => worker,
    NotAllowed: () => "",
    NotFound: () => "",
    WrongState: () => "",
    RequestReused: () => "",
    Broken: () => "",
    NotSignedIn: () => "",
    NoAnswer: () => "",
  })
  assert.equal(said, "approved")
})

test("a dropped connection is tried again, and still happens once", async () => {
  drops = 1
  const before = w.db.rows("task").length
  good(await sdk("ada").task.plan({ title: "Once", budget: 1 }))
  assert.equal(w.db.rows("task").length, before + 1)
})

test("a server that is gone is a named error, with the request to ask about again", async () => {
  const answer = await connect<typeof factory>({ url: "http://localhost:1" }).task.plan(
    { title: "x", budget: 1 },
    { request: "mine" },
  )
  assert.deepEqual(refusal(answer), { tag: "NoAnswer", request: "mine" })
})

test("each kind of no has its own status", async () => {
  const statuses = async (...given: Parameters<typeof post>) => (await post(...given)).status
  assert.equal(await statuses("/task/plan", { input: { title: "x", budget: 1 } }), 200)
  assert.equal(await statuses("/task/plan", { input: { title: "x" } }), 400)
  assert.equal(await statuses("/task/plan", "{"), 400)
  assert.equal(await statuses("/task/plan", "[]"), 400)
  assert.equal(await statuses("/task/plan", {}, { authorization: "" }), 401)
  assert.equal(await statuses("/task/plan", {}, { authorization: "Bearer pi" }), 403)
  assert.equal(await statuses("/task/show", { id: "nope" }), 404)
  const { id } = JSON.parse(await (await post("/task/plan", { input: { title: "x", budget: 1 } })).text())
  assert.equal(await statuses("/run/open", { input: { task: id, worker: "pi", cost: 2 } }), 422)
  await post("/task/cancel", { id })
  assert.equal(await statuses("/task/cancel", { id }), 409)
  assert.equal((await fetch(url + "/task/plan")).status, 400)
})

test("sign-in code that breaks lets nobody in", async () => {
  const broken = http(w.live, {
    who: () => {
      throw new Error("keys are down")
    },
  })
  assert.equal((await broken(new Request("http://x/task/plan", { method: "POST" }))).status, 401)
  assert.equal(w.broken.pop(), "working out who is asking: keys are down")
})

test("the caller's trace carries on into the app", async () => {
  await post(
    "/task/plan",
    { input: { title: "x", budget: 1 } },
    { traceparent: "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01" },
  )
  const event = w.signals.events.at(-1)
  assert.deepEqual([event?.trace, event?.parent], ["a".repeat(32), "b".repeat(16)])
})

test("an agent gets only its own tools, through a real MCP client", async () => {
  const { run } = await busy(w)
  const agent = async (key: string) => {
    const client = new Client({ name: "test", version: "1" })
    const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    })
    await client.connect(transport as Parameters<typeof client.connect>[0])
    return client
  }
  const worker = await agent("pi")
  const { tools: given } = await worker.listTools()
  assert.deepEqual(
    given.map(({ name }) => name),
    ["run_submit", "question_ask", "run_mine"],
  )
  const refused = await worker.callTool({ name: "run_approve", arguments: { id: run } })
  assert.deepEqual([refused.isError, refused.structuredContent], [true, { tag: "NotAllowed", needs: [] }])
  const said = await worker.callTool({ name: "run_submit", arguments: { id: run, files: [] } })
  assert.deepEqual([said.isError, said.structuredContent], [true, { tag: "NoFiles" }])
  const done = await worker.callTool({ name: "run_submit", arguments: { id: run, files: ["a.ts"] } })
  assert.deepEqual([done.isError, done.structuredContent], [false, { id: run, state: "checking" }])
  assert.deepEqual(
    (await (await agent("bo")).listTools()).tools.map(({ name }) => name),
    ["run_approve", "run_reject", "run_queue"],
  )
  await assert.rejects(agent("nobody"))
})

test("a role that isn't for agents gets no tools, even when the person is allowed", () => {
  assert.deepEqual(tools(factory, people.ada), [])
  const [submit] = tools(factory, people.pi)
  assert.deepEqual(submit, {
    name: "run_submit",
    description: "Hand in the finished files. Works when the run is working. It can say no with NoFiles.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The id of the run" },
        files: { type: "array", items: { type: "string", minLength: 1 } },
      },
      required: ["id", "files"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
  })
})

test("the command line runs, explains itself, and tells scripts how it went", async () => {
  const say = (words: string, key = "ada") => commandLine(factory, remote({ url, key }))(words.split(" "))
  const planned = await say("task plan --title Search --budget 500")
  assert.equal(planned.code, 0)
  const { id } = JSON.parse(planned.text)
  const over = await say(`run open --task ${id} --worker pi --cost=501`)
  assert.deepEqual([over.code, JSON.parse(over.text).tag], [1, "BudgetSpent"])
  assert.equal((await say(`run open --task ${id} --worker pi --cost lots`)).code, 2)
  assert.equal((await say(`run open --task ${id} --speed 9`)).code, 2)
  assert.match(
    (await say("run open --help")).text,
    /--cost +a whole number[\s\S]*It can say no with BudgetSpent\./,
  )
  assert.match((await say("")).text, /run approve <id> +Accept the work\./)
  assert.equal((await commandLine(factory, remote({ url: "http://localhost:1" }))(["task", "show", "x"])).code, 3)
})

test("the OpenAPI file describes every operation people can ask for, and its errors", () => {
  const { paths, ...rest }: any = openapi(factory)
  assert.equal(rest.openapi, "3.1.0")
  assert.deepEqual(Object.keys(paths).sort(), [
    "/question/ask",
    "/question/reply",
    "/question/waiting",
    "/run/approve",
    "/run/cost",
    "/run/mine",
    "/run/open",
    "/run/queue",
    "/run/reject",
    "/run/submit",
    "/task/cancel",
    "/task/plan",
    "/task/show",
  ])
  const said = paths["/run/open"].post.responses[422].content["application/json"].schema.properties.error.oneOf
  assert.deepEqual(
    said.map((one: any) => one.properties.tag.const),
    ["BudgetSpent"],
  )
})
