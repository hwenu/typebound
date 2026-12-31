import { okSync } from "#modules/result/service.js"
import type { App } from "#modules/language/service.js"
import { needs, type Field, type Fields } from "#modules/language/fields.js"
import { errorsOf, layout } from "#modules/plan/layout.js"
import { groupOf } from "#modules/run/answers.js"
import type { Answer } from "#modules/run/types.js"
import { remote, type Remote } from "./client.js"

export type Printed = { readonly code: number; readonly text: string }
type Command = { name: string; does: string; needsId: boolean; input: Fields; says: string[] }

type Environment = Readonly<Record<string, string | undefined>>

/**
 * A command line for the whole app. Give it `process.env`, and it reads where the app is and who you are
 * from two variables named after the app. Or give it a function that asks some other way.
 */
export function commandLine(app: App, from: Environment | Remote): (words: readonly string[]) => Promise<Printed> {
  const commands = commandsOf(app)
  const names = variablesFor(app)
  const about =
    typeof from === "function"
      ? []
      : ["", `${names.url} says where the app is, and ${names.key} says who you are.`]

  return async (words) => {
    const flagsAt = words.findIndex((word) => word.startsWith("--"))
    const plain = flagsAt === -1 ? words : words.slice(0, flagsAt)
    const flags = flagsAt === -1 ? [] : words.slice(flagsAt)
    const [thing, part, id, ...rest] = plain
    const command = commands.find(({ name }) => name === `${thing}.${part}`)
    if (!command)
      return { code: thing && thing !== "help" ? 2 : 0, text: listCommands(app, commands, thing, about) }
    if (flags.includes("--help")) return { code: 0, text: help(app, command) }
    if (rest.length || (id !== undefined) !== command.needsId) return { code: 2, text: help(app, command) }
    const read = readFlags(command.input, flags)
    if (typeof read === "string") return { code: 2, text: `${read}\n\n${help(app, command)}` }
    const { input, request, could } = read
    const ask = typeof from === "function" ? from : remoteIn(from, names)
    if (typeof ask === "string") return { code: 2, text: ask }
    return print(await ask({ name: command.name, id: id ?? null, input, request, could }))
  }
}

/** `factory` reads FACTORY_URL, and `softwareFactory` reads SOFTWARE_FACTORY_URL. */
function variablesFor({ name }: App) {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^A-Za-z0-9]+/g, "_")
  return { url: `${words}_URL`.toUpperCase(), key: `${words}_KEY`.toUpperCase() }
}

/** Gives back what to tell the person instead, when the address is missing or mistyped. */
function remoteIn(environment: Environment, names: { url: string; key: string }): Remote | string {
  const [url, key] = [environment[names.url], environment[names.key]]
  if (!url) return `${names.url} isn't set. It says where the app is, such as http://localhost:3000.`
  const client = okSync(() => remote({ url, ...(key && { key }) }))
  return client.ok
    ? client.value
    : `${names.url} is "${url}", which isn't an address. It needs all of it, such as http://localhost:3000.`
}

/** 0 worked, 1 a no, 2 used wrongly, 3 broken or unanswered. Scripts can tell them apart. */
function print(answer: Answer): Printed {
  const text = JSON.stringify(answer.ok ? answer : answer.error, null, 2)
  if (answer.ok) return { code: 0, text }
  const group = groupOf(answer.error.tag)
  return { code: group === "input" ? 2 : group === "bug" || group === "outside" ? 3 : 1, text }
}

function commandsOf(app: App): Command[] {
  const { steps, reads } = layout(app)
  const asked = [...steps.values()].filter(({ operation }) => operation.who.some(({ role }) => role !== "system"))
  return [
    ...asked.map((step) => ({
      name: step.name,
      does: step.operation.does,
      needsId: !step.operation.creates,
      input: step.operation.input,
      says: errorsOf(step).map(({ error }) => error.tag),
    })),
    ...[...reads.values()].map(({ name, read }) => ({
      name,
      does: read.does,
      needsId: read.answer === "one",
      input: read.input,
      says: [],
    })),
  ]
}

function listCommands(
  app: App,
  commands: readonly Command[],
  thing: string | undefined,
  about: readonly string[],
) {
  const shown = commands.filter(({ name }) => name.startsWith(`${thing}.`))
  const rows = shown.length ? shown : commands
  const width = Math.max(...rows.map((one) => usage(one).length))
  return [
    `${app.name} <thing> <operation> [id] [--field value]`,
    "",
    ...rows.map((one) => `  ${usage(one).padEnd(width)}  ${one.does}`),
    ...about,
  ].join("\n")
}

function usage({ name, needsId }: Command) {
  return `${name.replace(".", " ")}${needsId ? " <id>" : ""}`
}

function help(app: App, command: Command): string {
  const { does, input, says } = command
  const width = Math.max(9, ...Object.keys(input).map((name) => name.length))
  const flag = (name: string, about: string) => `  --${name.padEnd(width)}  ${about}`
  const flags = Object.entries(input).map(([name, field]) =>
    flag(name, [needs(field), field.optional && "optional", field.note].filter(Boolean).join(", ")),
  )
  return [
    `${app.name} ${usage(command)}`,
    does,
    ...(flags.length ? ["", ...flags] : []),
    "",
    flag("could", "only ask whether it would work"),
    flag("request", "an id of your own, so sending it twice does it once"),
    ...(says.length ? ["", `It can say no with ${says.join(", ")}.`] : []),
  ].join("\n")
}

type Read = { input: Record<string, unknown>; request: string | null; could: boolean }

function readFlags(fields: Fields, words: readonly string[]): Read | string {
  const input: Record<string, unknown> = {}
  const read: Read = { input, request: null, could: false }
  for (let at = 0; at < words.length; at += 1) {
    const [name = "", joined] = split(words[at] ?? "")
    if (name === "could") {
      read.could = true
      continue
    }
    const value = joined ?? words[(at += 1)]
    const field = fields[name]
    if (value === undefined) return `--${name} needs a value.`
    if (name === "request" && !field) {
      read.request = value
      continue
    }
    if (!field) return `There is no --${name} here.`
    if (field.kind === "list" && field.of && !value.startsWith("["))
      input[name] = [...[input[name] ?? []].flat(), convert(field.of, value)]
    else input[name] = convert(field, value)
  }
  return read
}

function split(word: string): [string, string?] {
  const equals = word.indexOf("=")
  return equals === -1 ? [word.slice(2)] : [word.slice(2, equals), word.slice(equals + 1)]
}

/** Words from a terminal become the field's own kind. Anything that doesn't fit is left for the plan to refuse. */
function convert({ kind }: Field, word: string): unknown {
  if (kind === "boolean") return word === "true" ? true : word === "false" ? false : word
  if (kind === "time") return /^\d+$/.test(word) ? Number(word) : new Date(word).getTime()
  if (kind === "number" || kind === "integer") return word.trim() === "" ? word : Number(word)
  if (kind !== "list" && kind !== "group") return word
  const parsed = okSync(() => JSON.parse(word))
  return parsed.ok ? parsed.value : word
}
