import { record, TypeboundError } from "../schema.js"
// Canonical encoding and SHA-256 fingerprinting of action terms (never persists raw secrets).
const encoder = new TextEncoder()

function canonicalTerms(value: unknown, path = new Set<object>()): string {
  if (typeof value === "bigint") return `bi:${value}`
  if (value instanceof ArrayBuffer) return `bytes:${Array.from(new Uint8Array(value)).join(",")}`
  if (ArrayBuffer.isView(value)) {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    return `bytes:${Array.from(bytes).join(",")}`
  }
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return JSON.stringify(value)
  if (!Array.isArray(value) && !record(value)) throw new TypeboundError("request", "Unsupported request value")
  if (path.has(value)) throw new TypeboundError("request", "Cyclic request")
  path.add(value)
  const encoded = Array.isArray(value)
    ? `[${Array.from(value, (v) => canonicalTerms(v, path)).join(",")}]`
    : objectTerms(value, path)
  path.delete(value)
  return encoded
}

function objectTerms(value: Record<string, unknown>, path: Set<object>) {
  if (Object.getOwnPropertySymbols(value).length) throw new TypeboundError("request", "Unsupported request key")
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalTerms(v, path)}`).join(",")}}`
}

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let out = ""
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0")
  return out
}

/** The original wire format names scope "company". Keep old receipts comparable. */
export async function hashTerms(scope: string, action: string, input: Record<string, unknown>): Promise<string> {
  const payload = canonicalTerms({ company: scope, action, input })
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(payload))
  return `sha256:${toHex(digest)}`
}
