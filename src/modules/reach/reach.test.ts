import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { Agent, createServer, request as send, type Server } from "node:http"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { match, start, type Actor } from "typebound"
import { mcp, tools, useTool } from "typebound/agents"
import { commandLine } from "typebound/cli"
import { connect, remote } from "typebound/client"
import { http, openapi } from "typebound/http"
import { memory } from "typebound/memory"
import { listener } from "typebound/node"
import { billing } from "../../../test/support/billing.ts"
import { factory } from "../../../examples/workflow/app.ts"
import { busy, good, people, refusal, world } from "../../../test/support/world.ts"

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
  server = createServer((incoming, outgoing) => {
    const handle = async (request: Request) => {
      const response = await (incoming.url === "/mcp" ? agents : api)(request)
      if (drops > 0) {
        drops -= 1
        outgoing.destroy()
      }
      return response
    }
    listener(handle)(incoming, outgoing)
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

test("the SDK keeps null list items in place and reads omitted fields as null", async () => {
  const actor = { id: "clerk", roles: ["clerk"] }
  const live = start(billing, { store: memory() })
  const handle = http(live, { who: () => actor })
  const { invoice } = connect<typeof billing>({ url, fetch: (input, init) => handle(new Request(input, init)) })
  const { id } = good(await invoice.draft({ notes: ["first", null], lines: [null, { tags: ["new"] }] }))
  const shown = good(await invoice.show(id))
  assert.deepEqual(shown.notes, ["first", null])
  assert.deepEqual(shown.lines, [null, { tags: ["new"], notes: null }])
  const bad = await live.ask({ name: "invoice.draft", actor, input: { notes: [], lines: [{ tags: [null] }] } })
  assert.deepEqual(refusal(bad), { tag: "BadInput", problems: [{ field: "lines[0].tags[0]", needs: "text" }] })
})

test("a dropped connection is tried again, and still happens once", async () => {
  drops = 1
  const before = w.db.rows("task").length
  const input = { title: "Once", budget: 1 }
  const planned = sdk("ada").task.plan(input)
  input.title = "Edited"
  const { id } = good(await planned)
  assert.equal(good(await w.ada.task.show(id)).title, "Once")
  assert.equal(w.db.rows("task").length, before + 1)
})

test("a lost request is retried with the files given before waiting for a key", async () => {
  const w = world()
  const { run } = await busy(w)
  const handle = http(w.live, { who })
  const sent: [string | null, string][] = []
  const me = connect<typeof factory>({
    url,
    key: async () => "pi",
    async fetch(input, init) {
      const request = new Request(input, init)
      sent.push([request.headers.get("idempotency-key"), await request.clone().text()])
      if (sent.length === 1) throw new Error("lost request")
      return handle(request)
    },
  })
  const input = { files: ["a.ts"] }
  const options = { request: "submit-once" }
  const submitted = me.run.submit(run, input, options)
  input.files[0] = "b.ts"
  good(await submitted)
  const body = JSON.stringify({ id: run, input: { files: ["a.ts"] }, could: false })
  assert.deepEqual(sent, [
    [options.request, body],
    [options.request, body],
  ])
  assert.deepEqual(good(await w.bo.run.queue()).found[0]?.files, ["a.ts"])
  assert.deepEqual(refusal(await me.run.submit(run, input, options)), { tag: "RequestReused" })
})

test("an input that cannot be sent as JSON still gives NoAnswer with its request id", async () => {
  const ask = remote({ url, key: "ada" })
  const answer = await ask({ name: "task.plan", input: { budget: 1n }, request: "mine" })
  assert.deepEqual(refusal(answer), { tag: "NoAnswer", request: "mine" })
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

test("only a POST can change something, whatever else is sent", async () => {
  const before = w.db.rows("task").length
  const body = JSON.stringify({ input: { title: "x", budget: 1 } })
  for (const method of ["DELETE", "PUT", "PATCH"]) {
    const response = await fetch(`${url}/task/plan`, { method, body, headers: { authorization: "Bearer ada" } })
    assert.deepEqual(
      [response.status, (await response.json()).error.problems],
      [400, [{ field: "method", needs: "to be POST" }]],
    )
  }
  assert.equal(await raw({ method: "GET", path: "/task/plan", key: "ada", body }), 400)
  assert.equal(w.db.rows("task").length, before)
})

/** One request on a connection that stays open, the way a busy client sends them. */
const agent = new Agent({ keepAlive: true, maxSockets: 1 })
after(() => agent.destroy())
const raw = ({ method = "POST", path = "/task/plan", key = "", body = "" }) =>
  new Promise<number | undefined>((resolve, reject) => {
    const { port } = new URL(url)
    const headers = { authorization: `Bearer ${key}`, "content-length": Buffer.byteLength(body) }
    send({ port, method, path, headers, agent }, (response) => {
      response.resume().once("end", () => resolve(response.statusCode))
    })
      .once("error", reject)
      .end(body)
  })

test("a request that is too big is refused, and the connection still works", async () => {
  const before = w.db.rows("task").length
  const plan = (title: string) => JSON.stringify({ input: { title, budget: 1 } })
  const big = plan("a".repeat(3_000_000))
  const answer = await post("/task/plan", big)
  assert.deepEqual(
    [answer.status, await answer.json()],
    [413, { ok: false, error: { tag: "BadInput", problems: [{ field: "body", needs: "to be at most 1 MB" }] } }],
  )
  assert.equal(await raw({ key: "ada", body: big }), 413)
  assert.equal(await raw({ path: "/mcp", key: "pi", body: big }), 413)
  assert.equal(await raw({ key: "nobody", body: big }), 401)
  assert.equal(w.db.rows("task").length, before)
  assert.equal(await raw({ key: "ada", body: plan("small") }), 200)
  assert.equal(await raw({ key: "ada", body: plan("é".repeat(400_000)) }), 200)

  const strict = http(w.live, { who, maxBytes: 20 })
  const headers = { authorization: "Bearer ada" }
  const tiny = await strict(new Request("http://x/task/plan", { method: "POST", headers, body: plan("small") }))
  assert.match(await tiny.text(), /to be at most 20 bytes/)
})

test("an address that makes no sense doesn't stop the server", async () => {
  assert.equal(await raw({ path: "http://x:y/", key: "ada" }), 400)
  assert.equal(await raw({ key: "ada", body: JSON.stringify({ input: { title: "x", budget: 1 } }) }), 200)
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
  assert.deepEqual(
    [refused.isError, refused.structuredContent],
    [true, { tag: "NotAllowed", needs: ["reviewer"] }],
  )
  const { name, outcome, who: asked } = w.signals.events.at(-1) ?? {}
  assert.deepEqual([name, outcome, asked], ["run.approve", "NotAllowed", "pi"])
  const said = await worker.callTool({ name: "run_submit", arguments: { id: run, files: [] } })
  assert.deepEqual([said.isError, said.structuredContent], [true, { tag: "NoFiles" }])
  const done = await worker.callTool({ name: "run_submit", arguments: { id: run, files: ["a.ts"] } })
  assert.deepEqual([done.isError, done.structuredContent], [false, { id: run, state: "checking", repeat: false }])
  assert.deepEqual(
    (await (await agent("bo")).listTools()).tools.map(({ name }) => name),
    ["run_approve", "run_reject", "run_queue"],
  )
  await assert.rejects(agent("nobody"))
})

test("a role that isn't for agents gets no tools, even when the person is allowed", async () => {
  assert.deepEqual(tools(factory, people.ada), [])
  const plan = { title: "x", budget: 1 }
  assert.deepEqual(refusal(await useTool(w.live, people.ada, "task_plan", plan)), {
    tag: "NotAllowed",
    needs: ["manager"],
  })
  assert.deepEqual(refusal(await useTool(w.live, people.pi, "run_fly", {})), {
    tag: "BadInput",
    problems: [{ field: "operation", needs: "to be one that is in the plan" }],
  })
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

test("the command line says what is missing, instead of that nobody answered", async () => {
  const say = async (environment: Record<string, string>, words = "task show x") => {
    const { code, text } = await commandLine(factory, environment)(words.split(" "))
    return [code, text]
  }
  assert.deepEqual(await say({}), [
    2,
    "FACTORY_URL isn't set. It says where the app is, such as http://localhost:3000.",
  ])
  assert.deepEqual(await say({ FACTORY_URL: "localhost:3000" }), [
    2,
    'FACTORY_URL is "localhost:3000", which isn\'t an address. It needs all of it, such as http://localhost:3000.',
  ])
  assert.match(String((await say({ FACTORY_URL: url }))[1]), /NotSignedIn/)
  const [code] = await say({ FACTORY_URL: url, FACTORY_KEY: "ada" }, "task plan --title Search --budget 5")
  assert.equal(code, 0)
  const { text } = await commandLine({ ...factory, name: "softwareFactory" }, {})([])
  assert.match(text, /SOFTWARE_FACTORY_URL says where the app is/)
  for (const wrong of ["", "localhost:3000", "/api"])
    assert.throws(() => connect<typeof factory>({ url: wrong }), /isn't an address/)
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

test("OpenAPI and agent tools distinguish optional lists, items and group fields", () => {
  const { paths }: any = openapi(billing)
  const input = paths["/invoice/draft"].post.requestBody.content["application/json"].schema.properties.input
  const output = paths["/invoice/show"].post.responses[200].content["application/json"].schema
  const draft = tools(billing, { id: "clerk", roles: ["clerk"] }).find(({ name }) => name === "invoice_draft")
  assert.deepEqual(draft?.inputSchema, input)
  assert.deepEqual(input.required, ["notes"])
  assert.ok(output.required.includes("lines"))

  const word = { type: "string", minLength: 1 }
  const empty = { type: "null" }
  const notes = { type: "array", items: { anyOf: [word, empty] } }
  for (const [schema, required] of [
    [input, ["tags"]],
    [output, ["tags", "notes"]],
  ]) {
    const { properties } = schema
    assert.deepEqual(properties.notes, notes)
    const [lines, noLines] = properties.lines.anyOf
    assert.deepEqual(noLines, empty)
    assert.equal(lines.type, "array")
    const [line, noLine] = lines.items.anyOf
    assert.deepEqual(noLine, empty)
    assert.deepEqual(line.required, required)
    assert.deepEqual(line.properties.tags, { type: "array", items: word })
    assert.deepEqual(line.properties.notes, { anyOf: [notes, empty] })
  }
})
