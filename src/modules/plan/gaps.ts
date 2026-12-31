import type { App } from "#modules/language/service.js"
import { layout } from "./layout.js"

/** One piece of code the plan still needs from somebody. */
export type Gap = {
  readonly name: string
  readonly thing: string
  readonly part: string
  readonly kind: "operation" | "read" | "outside"
  /** The functions it has to have. An operation or a read is a single function. */
  readonly functions: readonly string[]
}

export function gaps(app: App): Gap[] {
  const { steps, reads, calls } = layout(app)
  const found: Gap[] = []
  for (const { name, thing, move, operation } of steps.values())
    if (Object.values(operation.sets).includes("work"))
      found.push({ name, thing, part: move, kind: "operation", functions: [] })
  for (const { name, thing, read } of reads.values())
    if (read.answer === "worked out") found.push({ name, thing, part: partOf(name), kind: "read", functions: [] })
  for (const { name, thing, outside } of calls.values())
    found.push({
      name,
      thing,
      part: partOf(name),
      kind: "outside",
      functions: outside.ifUnsure === "look" ? ["send", "look"] : ["send"],
    })
  return found
}

function partOf(name: string) {
  return name.slice(name.indexOf(".") + 1)
}

/** What is missing, and what was written that the plan never asked for. */
export function workProblems(app: App, work: { readonly [thing: string]: object | undefined }): string[] {
  const wanted = gaps(app)
  const missing = wanted.flatMap(({ name, thing, part, functions }) => {
    const code: unknown = Reflect.get(Object(work[thing]), part)
    if (!functions.length) return typeof code === "function" ? [] : [`${name} still needs its code.`]
    return functions
      .filter((one) => typeof Reflect.get(Object(code), one) !== "function")
      .map((one) => `${name} still needs its code to ${one}.`)
  })
  const extra = Object.entries(work).flatMap(([thing, parts]) =>
    Object.keys(parts ?? {})
      .map((part) => `${thing}.${part}`)
      .filter((name) => !wanted.some((gap) => gap.name === name))
      .map((name) => `There is code for ${name}, but the plan has no gap there.`),
  )
  return [...missing, ...extra]
}
