import { schema, type Fields } from "#modules/language/fields.js"
import type { App } from "#modules/language/service.js"
import { errorsOf, layout } from "#modules/plan/layout.js"
import type { Step } from "#modules/plan/types.js"
import type { Answer } from "#modules/run/types.js"
import type { Live } from "#modules/run/service.js"
import { readBody, sizeWords, usualMaxBytes } from "./internal/body.js"
import { whoAsks } from "./service.js"
import type { Who } from "./types.js"

type Running = Pick<Live<unknown>, "ask" | "engine">
type Settings = {
  /** Work out who is asking from the request: a session, a key, a token. Give back null for a stranger. */
  readonly who: Who
  /** The biggest request to accept. 1 MB if you leave it out. */
  readonly maxBytes?: number
}

const statuses: { readonly [tag: string]: number } = {
  BadInput: 400,
  NotSignedIn: 401,
  NotAllowed: 403,
  NotFound: 404,
  WrongState: 409,
  RequestReused: 409,
  RequestRepeated: 409,
  Taken: 409,
  Broken: 500,
}

/** Everything over HTTP, for any host that takes a Request and gives back a Response. */
export function http(
  live: Running,
  { who, maxBytes = usualMaxBytes }: Settings,
): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== "POST") return badRequest("method", "to be POST")
    const actor = await whoAsks(live, who, request)
    if (!actor) return answerWith({ ok: false, error: { tag: "NotSignedIn" } })
    const read = await readBody(request, maxBytes)
    if ("wrong" in read && read.wrong === "size")
      return badRequest("body", `to be at most ${sizeWords(maxBytes)}`, 413)
    const body = "json" in read ? objectIn(read.json) : null
    if (!body) return badRequest("body", "to be a JSON object")
    const [thing = "", part = ""] = new URL(request.url).pathname.split("/").filter(Boolean).slice(-2)
    const id = body["id"]
    return answerWith(
      await live.ask({
        name: `${thing}.${part}`,
        actor,
        id: typeof id === "string" ? id : null,
        input: body["input"],
        could: body["could"] === true,
        request: request.headers.get("idempotency-key"),
        traceparent: request.headers.get("traceparent"),
      }),
    )
  }
}

function answerWith(answer: Answer): Response {
  const replayed =
    (answer.ok && answer["repeat"] === true) || (!answer.ok && answer.error.tag === "RequestRepeated")
  return Response.json(answer, {
    status: answer.ok ? 200 : (statuses[answer.error.tag] ?? 422),
    ...(replayed && { headers: { "idempotency-replayed": "true" } }),
  })
}

function badRequest(field: string, needs: string, status = 400): Response {
  return Response.json({ ok: false, error: { tag: "BadInput", problems: [{ field, needs }] } }, { status })
}

function objectIn(raw: unknown): Record<string, unknown> | null {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? { ...raw } : null
}

/** The same thing described as OpenAPI, so other languages can generate their own SDK. */
export function openapi(app: App): Record<string, unknown> {
  const { steps, reads } = layout(app)
  const paths: Record<string, unknown> = {}
  for (const step of steps.values()) {
    const { operation, name } = step
    if (operation.who.every(({ role }) => role === "system")) continue
    const shown = pick(operation.record.fields, operation.shows)
    paths[pathOf(name)] = {
      post: {
        ...described(name, operation.does),
        ...sends(!operation.creates, operation.input),
        responses: responses({ ...thingSchema(shown), repeat: { type: "boolean" } }, refusals(step)),
      },
    }
  }
  for (const { name, read } of reads.values()) {
    const row = thingSchema(pick(read.record.fields, read.shows))
    const gives =
      read.answer === "one"
        ? row
        : read.answer === "many"
          ? { found: { type: "array", items: object(row) } }
          : propertiesOf(read.gives)
    paths[pathOf(name)] = {
      post: {
        ...described(name, read.does),
        ...sends(read.answer === "one", read.input),
        responses: responses(gives, []),
      },
    }
  }
  return {
    openapi: "3.1.0",
    info: { title: app.name, version: "1" },
    security: [{ key: [] }],
    components: { securitySchemes: { key: { type: "http", scheme: "bearer" } } },
    paths,
  }
}

function pathOf(name: string) {
  return `/${name.replace(".", "/")}`
}

function pick(fields: Fields, names: readonly string[]): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([name]) => names.includes(name)))
}

function described(name: string, summary: string) {
  return {
    operationId: name.replace(".", "_"),
    summary,
    parameters: [{ name: "idempotency-key", in: "header", schema: { type: "string" } }],
  }
}

function object(properties: Record<string, unknown>) {
  return { type: "object", properties, required: Object.keys(properties) }
}

function propertiesOf(fields: Fields): Record<string, unknown> {
  return schema(fields, "output").properties
}

function thingSchema(shown: Fields) {
  return { id: { type: "string" }, state: { type: "string" }, ...propertiesOf(shown) }
}

function sends(needsId: boolean, input: Fields) {
  const properties = {
    ...(needsId && { id: { type: "string" } }),
    ...(Object.keys(input).length && { input: schema(input) }),
  }
  return { requestBody: { required: true, content: { "application/json": { schema: object(properties) } } } }
}

function refusals(step: Step) {
  return errorsOf(step).map(({ error }) => object({ tag: { const: error.tag }, ...propertiesOf(error.fields) }))
}

function responses(gives: Record<string, unknown>, declared: readonly object[]) {
  const failure = (error: object) => ({ "application/json": { schema: object({ ok: { const: false }, error }) } })
  const known = { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] }
  return {
    200: {
      description: "It worked.",
      content: { "application/json": { schema: object({ ok: { const: true }, ...gives }) } },
    },
    ...(declared.length && {
      422: { description: "The business says no.", content: failure({ oneOf: declared }) },
    }),
    default: { description: "It didn't happen.", content: failure(known) },
  }
}
