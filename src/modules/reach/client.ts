import { ok, okSync } from "#modules/result/service.js"
import type { Answer } from "#modules/run/types.js"
import type { Client } from "#modules/run/client.js"

// Names TypeScript needs when it writes .d.ts files for functions that wrap remote().
export type { Answer, AnyError } from "#modules/run/types.js"

export type NotSignedIn = { readonly tag: "NotSignedIn"; readonly in?: string }
/** Nobody answered. It may have happened. Send the same request again to find out safely. */
export type NoAnswer = { readonly tag: "NoAnswer"; readonly request: string; readonly in?: string }

type Settings = {
  readonly url: string
  /** Sent as a bearer token. Give a function if it changes. */
  readonly key?: string | (() => string | Promise<string>)
  readonly headers?: Readonly<Record<string, string>>
  /** How long each try can take, in milliseconds. */
  readonly within?: number
  readonly fetch?: typeof fetch
}
export type Sent = { name: string; id?: string | null; input?: unknown; request?: string | null; could?: boolean }
export type Remote = (sent: Sent) => Promise<Answer>

const pauses = [200, 1_000]

/** Ask over the network. Tries again with the same request id, so a retry never does something twice. */
export function remote(settings: Settings): Remote {
  return overHttp(settings)
}

function overHttp(
  { url, key, headers = {}, within = 30_000, fetch: send = fetch }: Settings,
  accepts: (answer: Answer, sent: Sent) => boolean = () => true,
): Remote {
  const address = addressOf(url, send)

  async function attempt(
    { name, body }: { readonly name: string; readonly body: string },
    request: string,
  ): Promise<Answer | null> {
    const result = await ok(async () => {
      const token = typeof key === "function" ? await key() : key
      const response = await send(`${address}/${name.replace(".", "/")}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": request,
          ...(token && { authorization: `Bearer ${token}` }),
          ...headers,
        },
        body,
        signal: AbortSignal.timeout(within),
      })
      const answer: unknown = await response.json()
      return isAnswer(answer) ? answer : null
    })
    return result.ok ? result.value : null
  }

  return async ({ name, id = null, input = {}, could = false, request: given = null }) => {
    const request = given ?? crypto.randomUUID()
    // The caller can change the input even while we wait for the first token.
    const body = okSync(() => JSON.stringify({ id, input, could }))
    if (!body.ok) return { ok: false, error: { tag: "NoAnswer", request } }
    const sent = { name, id, request: given, body: body.value }
    for (const pause of [0, ...pauses]) {
      if (pause) await new Promise((resolve) => setTimeout(resolve, pause))
      const answer = await attempt(sent, request)
      if (answer && accepts(answer, sent)) return answer
    }
    return { ok: false, error: { tag: "NoAnswer", request } }
  }
}

/** A mistyped address is a mistake to fix. Calling it "no answer" would send people looking for a server. */
function addressOf(url: string, send: typeof fetch): string {
  const address = url.replace(/\/$/, "")
  // With a fetch of your own, what counts as an address is up to you.
  if (send !== fetch || canFetch(`${address}/`)) return address
  throw new TypeError(`"${url}" isn't an address. Give all of it, such as https://factory.example.com.`)
}

/** Browsers also take addresses without the first part, so ask the platform. */
function canFetch(address: string): boolean {
  const request = okSync(() => new Request(address))
  return request.ok && /^https?:/.test(request.value.url)
}

function isAnswer(raw: unknown): raw is Answer {
  const { ok, error }: { ok?: unknown; error?: unknown } = Object(raw)
  return ok === true || (ok === false && typeof Object(error).tag === "string")
}

function isClientAnswer(answer: Answer, { id = null, request = null }: Sent): boolean {
  // Only operations take a request id in the typed SDK. Without either id, the call could
  // be a computed read that gives back no fields.
  if (!answer.ok || (id === null && request === null)) return true
  return (
    typeof answer.id === "string" &&
    typeof answer.state === "string" &&
    (request === null || typeof answer.repeat === "boolean")
  )
}

/**
 * The SDK. `connect<typeof factory>({ url, key })` has every operation, input and error typed
 * from the plan, and pulls none of the plan's code into your bundle.
 *
 * When you supply a record id or a request id, HTTP retries a success missing a string id or state.
 * The SDK relies on the server for fields from the plan. If you supply a function instead of a URL,
 * it must return the complete answer.
 */
export function connect<A>(settings: Settings | Remote): Client<A, NotSignedIn | NoAnswer>
export function connect(settings: Settings | Remote): object {
  const ask = typeof settings === "function" ? settings : overHttp(settings, isClientAnswer)
  const things = (could: boolean): object =>
    named((thing) =>
      could || thing !== "could" ? named((part) => call(ask, `${thing}.${part}`, could)) : things(true),
    )
  return things(false)
}

/** An object that makes up its parts as they are asked for. */
function named(make: (name: string) => unknown): object {
  return new Proxy(
    {},
    { get: (_, name) => (typeof name === "string" && name !== "then" ? make(name) : undefined) },
  )
}

function call(ask: Remote, name: string, could: boolean) {
  return (...given: unknown[]) => {
    const [id, input, options] = typeof given[0] === "string" ? given : [null, ...given]
    const request: unknown = Reflect.get(Object(options), "request")
    return ask({
      name,
      id: typeof id === "string" ? id : null,
      input: input ?? {},
      could,
      request: typeof request === "string" ? request : null,
    })
  }
}
