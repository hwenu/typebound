import { ok, okSync } from "#modules/result/service.js"
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http"
import { Readable } from "node:stream"

type Handle = (request: Request) => Promise<Response>

/** Puts `http(...)` or `mcp(...)` on Node's own server: `createServer(listener(handle)).listen(3000)`. */
export function listener(handle: Handle): RequestListener {
  return (incoming, outgoing) => void answer(handle, incoming, outgoing)
}

async function answer(handle: Handle, incoming: IncomingMessage, outgoing: ServerResponse) {
  const response = await responseTo(handle, incoming)
  outgoing.writeHead(response.status, Object.fromEntries(response.headers))
  outgoing.end(new Uint8Array(await response.arrayBuffer()))
  // Whatever nobody read has to go, or it blocks the next request on this connection.
  incoming.removeAllListeners("data").resume()
}

async function responseTo(handle: Handle, incoming: IncomingMessage): Promise<Response> {
  const request = requestFrom(incoming)
  if (!request) return new Response(null, { status: 400 })
  const response = await ok(() => handle(request))
  if (response.ok) return response.value
  console.error("the server broke:", response.error)
  return new Response(null, { status: 500 })
}

/** Null when the address or the method makes no sense. */
function requestFrom(incoming: IncomingMessage): Request | null {
  const { method = "GET", url = "/" } = incoming
  const headers = Object.entries(incoming.headers).map(([name, value]): [string, string] => [name, String(value)])
  const body = method === "GET" || method === "HEAD" ? {} : { body: Readable.toWeb(incoming), duplex: "half" }
  const request = okSync(() =>
    Reflect.construct(Request, [`http://localhost${url}`, { method, headers, ...body }]),
  )
  return request.ok ? request.value : null
}
