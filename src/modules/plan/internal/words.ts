import { needs, type Field, type Fields } from "#modules/language/fields.js"
import type { Source } from "#modules/language/operation.js"
import type { Role } from "#modules/language/role.js"

/** Small pieces of plain English, shared by everything that reads a plan out loud. */
export function listed(items: readonly string[], joiner = "and"): string {
  if (items.length < 2) return items.join("")
  return `${items.slice(0, -1).join(", ")} ${joiner} ${items.at(-1)}`
}

export function duration(ms: number): string {
  const units: [string, number][] = [
    ["day", 86_400_000],
    ["hour", 3_600_000],
    ["minute", 60_000],
    ["second", 1000],
  ]
  const [unit, size] = units.find(([, size]) => ms >= size && ms % size === 0) ?? ["millisecond", 1]
  const count = ms / size
  return `${count} ${unit}${count === 1 ? "" : "s"}`
}

export function fieldWords(name: string, field: Field): string {
  const extra = [
    field.optional && "can be empty",
    field.unique && "no two the same",
    field.logged && "in telemetry",
  ]
  const notes = [needs(field), ...extra.filter((one) => one !== undefined), ...(field.note ? [field.note] : [])]
  return `\`${name}\` (${notes.join(", ")})`
}

export function fieldsWords(fields: Fields): string {
  return listed(Object.entries(fields).map(([name, field]) => fieldWords(name, field)))
}

export function whoWords(who: readonly Role[]): string {
  const people = who.map(({ role, field }) => {
    if (role === "system")
      return field ? `the app, when the person behind it is the one in \`${field}\`` : "the app itself"
    return field ? `the ${role} named in \`${field}\`` : `a ${role}`
  })
  return `Only ${listed(people, "or")}.`
}

export function setWords(sets: { readonly [field: string]: Source }): string {
  const words = Object.entries(sets).map(([field, source]) => {
    if (typeof source === "object") return `\`${field}\` to ${JSON.stringify(source.fixed)}`
    if (source === "input") return `\`${field}\` from the input`
    if (source === "actor") return `\`${field}\` to whoever asked`
    if (source === "now") return `\`${field}\` to the time`
    return `\`${field}\` **by code**`
  })
  return words.length ? `Sets ${listed(words)}.` : ""
}

const quotedOrSpace = /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\s+/g

/**
 * A short mark for a piece of code. Rules decide things, so changing one changes the plan,
 * even though a plan can only show a rule's name. Laying the code out differently changes nothing.
 */
export function mark(code: unknown): string {
  let [high, low] = [0xdeadbeef, 0x41c6ce57]
  for (const letter of String(code).replace(quotedOrSpace, (_, quoted?: string) => quoted ?? "")) {
    const value = letter.charCodeAt(0)
    high = Math.imul(high ^ value, 2654435761)
    low = Math.imul(low ^ value, 1597334677)
  }
  return ((high ^ low) >>> 0).toString(16).padStart(8, "0")
}
