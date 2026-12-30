/** Random ids in the W3C trace format, so any tracing tool can read them. */
export function traceId(): string {
  return hex(16)
}

export function spanId(): string {
  return hex(8)
}

function hex(bytes: number) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

export function traceparent(trace: string, span: string): string {
  return `00-${trace}-${span}-01`
}

export function fromTraceparent(header: string | null | undefined): { trace: string; parent: string } | null {
  const [, trace, parent] = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(header ?? "") ?? []
  return trace && parent && !/^0+$/.test(trace) && !/^0+$/.test(parent) ? { trace, parent } : null
}
