// Only opaque, adapter-assigned identifiers are eligible. These labels are for joining
// diagnostics within one deployment. They cannot authorize, deduplicate or authenticate.
export function fingerprint(prefix: string, text: string) {
  let a = 2166136261,
    b = 0
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619)
    b = Math.imul(b, 31) + text.charCodeAt(i)
  }
  return `${prefix}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`
}

export const revisions = new WeakMap<object, () => string>()
export function jobLink(store: string, id: string) {
  return fingerprint("j", store + "/" + id)
}
