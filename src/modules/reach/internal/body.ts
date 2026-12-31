import { ok } from "#modules/result/service.js"

export type Body = { readonly json: unknown } | { readonly wrong: "json" | "size" }

/**
 * Read a request's JSON without keeping more than `maxBytes` of it. The rest is still read and
 * thrown away, because a server that hangs up halfway looks to the caller like no answer.
 */
export async function readBody(request: Request, maxBytes: number): Promise<Body> {
  const reader = request.body?.getReader()
  const decoder = new TextDecoder()
  let [text, size] = ["", 0]
  const body = await ok(async (): Promise<Body> => {
    for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
      size += part.value.byteLength
      if (size <= maxBytes) text += decoder.decode(part.value, { stream: true })
      else text = ""
    }
    return size > maxBytes ? { wrong: "size" } : { json: JSON.parse(text + decoder.decode() || "{}") }
  })
  return body.ok ? body.value : { wrong: "json" }
}

/** Room for any ordinary request, and too little to fill a server's memory. */
export const usualMaxBytes = 1_000_000

export function sizeWords(bytes: number): string {
  return bytes >= 1_000_000 ? `${bytes / 1_000_000} MB` : bytes >= 1000 ? `${bytes / 1000} kB` : `${bytes} bytes`
}
