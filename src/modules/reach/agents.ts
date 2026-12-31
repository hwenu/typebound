import type { App } from "#modules/language/service.js"
import { schema, type Fields } from "#modules/language/fields.js"
import type { Actor, Role } from "#modules/language/role.js"
import { errorsOf, layout } from "#modules/plan/layout.js"
import type { Step } from "#modules/plan/types.js"
import type { Answer } from "#modules/run/types.js"
import type { Live } from "#modules/run/service.js"
import { readBody, sizeWords, usualMaxBytes } from "./internal/body.js"
import { whoAsks } from "./service.js"
import type { Who } from "./types.js"

type Running = Pick<Live, "app" | "ask">
/** One tool, in the shape model providers and MCP both use. */
export type Tool = {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
  readonly annotations: { readonly readOnlyHint: boolean }
}

/**
 * The tools one agent gets: only the operations its own roles may use, and only roles the plan
 * marks with `{ agent: true }`. Asking for anything else is refused like any other call.
 */
export function tools(app: App, actor: Actor): Tool[] {
  const { steps, reads } = layout(app)
  return [
    ...[...steps.values()].filter(({ operation }) => canUse(operation.who, actor)).map(stepTool),
    ...[...reads.values()]
      .filter(({ read }) => canUse(read.who, actor))
      .map(({ name, read }) =>
        tool(name, read.does, read.answer === "one" ? read.record.name : null, read.input, true),
      ),
  ]
}

function canUse(who: readonly Role[], actor: Actor) {
  return who.some(({ role, agent }) => agent && actor.roles.includes(role))
}

function stepTool(step: Step): Tool {
  const { name, thing, operation, arrows } = step
  const says = errorsOf(step).map(({ error }) => error.tag)
  const when = operation.creates ? "" : ` Works when the ${thing} is ${[...arrows.keys()].join(" or ")}.`
  const no = says.length ? ` It can say no with ${says.join(", ")}.` : ""
  return tool(name, operation.does + when + no, operation.creates ? null : thing, operation.input, false)
}

function tool(name: string, description: string, idOf: string | null, input: Fields, readOnlyHint: boolean): Tool {
  const { properties, required, ...rest } = schema(input)
  const id = idOf === null ? {} : { id: { type: "string", description: `The id of the ${idOf}` } }
  return {
    name: name.replace(".", "_"),
    description,
    inputSchema: {
      ...rest,
      properties: { ...id, ...Object(properties) },
      required: [...Object.keys(id), ...[required].flat()],
    },
    annotations: { readOnlyHint },
  }
}

/** Use one tool. One this agent wasn't given is refused and recorded, like anything else it may not do. */
export async function useTool(
  { app, ask }: Running,
  actor: Actor,
  name: string,
  given: unknown,
  traceparent?: string | null,
): Promise<Answer> {
  const { id, ...input }: Record<string, unknown> = { ...Object(given) }
  const operation = name.replace("_", ".")
  return ask({
    name: operation,
    actor: asAgent(app, actor, operation),
    id: typeof id === "string" ? id : null,
    input,
    traceparent: traceparent ?? null,
  })
}

/** A role that the plan doesn't give to agents counts for nothing here, even for somebody who has it. */
function asAgent(app: App, actor: Actor, operation: string): Actor {
  const { steps, reads } = layout(app)
  const who = steps.get(operation)?.operation.who ?? reads.get(operation)?.read.who ?? []
  const forPeople = who.filter(({ agent }) => !agent).map(({ role }) => role)
  return { ...actor, roles: actor.roles.filter((role) => !forPeople.includes(role)) }
}

type Message = { readonly id?: unknown; readonly method?: unknown; readonly params?: unknown }
const versions = ["2025-06-18", "2025-03-26", "2024-11-05"]

/** Answer one MCP message. Gives back null when it doesn't need an answer. */
export async function mcpMessage(
  live: Running,
  actor: Actor,
  message: unknown,
  traceparent?: string | null,
): Promise<object | null> {
  const { id, method, params }: Message = Object(message)
  if (id === undefined || id === null) return null
  const reply = (result: object) => ({ jsonrpc: "2.0", id, result })
  const {
    name,
    arguments: given,
    protocolVersion,
  }: { name?: unknown; arguments?: unknown; protocolVersion?: unknown } = Object(params)
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: versions.find((version) => version === protocolVersion) ?? versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: live.app.name, version: "1" },
      })
    case "ping":
      return reply({})
    case "tools/list":
      return reply({ tools: tools(live.app, actor) })
    case "tools/call": {
      const answer = await useTool(live, actor, String(name), given, traceparent)
      const { ok, ...rest } = answer
      const told = answer.ok ? rest : answer.error
      return reply({
        content: [{ type: "text", text: JSON.stringify(told) }],
        structuredContent: told,
        isError: !ok,
      })
    }
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `There is no ${String(method)} here` } }
  }
}

/** An MCP server over HTTP. The key an agent connects with decides its role, never the agent itself. */
export function mcp(
  live: Running & Pick<Live, "engine">,
  { who, maxBytes = usualMaxBytes }: { readonly who: Who; readonly maxBytes?: number },
): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } })
    const actor = await whoAsks(live, who, request)
    if (!actor)
      return Response.json(
        { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Not signed in" } },
        { status: 401 },
      )
    const read = await readBody(request, maxBytes)
    if ("wrong" in read && read.wrong === "size")
      return Response.json(
        { jsonrpc: "2.0", id: null, error: { code: -32600, message: `Send at most ${sizeWords(maxBytes)}` } },
        { status: 413 },
      )
    if ("wrong" in read || Array.isArray(read.json))
      return Response.json(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Send one JSON message" } },
        { status: 400 },
      )
    const answer = await mcpMessage(live, actor, read.json, request.headers.get("traceparent"))
    return answer ? Response.json(answer) : new Response(null, { status: 202 })
  }
}
