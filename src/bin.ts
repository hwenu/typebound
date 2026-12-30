#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { registerHooks } from "node:module"
import { dirname, join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { App } from "./language/app.js"
import { brief, gaps, problems, readback } from "./plan/index.js"

const usage = `typebound check <app file>          Is the plan sound, and still the one that was approved?
typebound read <app file>           Print the plan in plain English.
typebound approve <app file>        Save it as PLAN.md. This is a person's job.
typebound gaps <app file>           List the code the plan still needs.
typebound brief <app file> <name>   Print what one agent needs to write one piece.`

type Printed = { code: number; text: string }

process.exitCode = await main(process.argv.slice(2))

async function main([command, file, name]: string[]): Promise<number> {
  const { code, text } =
    command && file ? await run(command, resolve(file), name) : { code: command ? 2 : 0, text: usage }
  console[code ? "error" : "log"](text)
  return code
}

async function run(command: string, file: string, name: string | undefined): Promise<Printed> {
  if (!existsSync(file)) return { code: 2, text: `There is no file at ${file}.` }
  const app = await appIn(file).catch((error: unknown) => String(error))
  if (typeof app === "string") return { code: 2, text: `Couldn't load ${relative(process.cwd(), file)}. ${app}` }
  if (!app) return { code: 2, text: `${relative(process.cwd(), file)} doesn't export an app().` }
  const approved = join(dirname(file), "PLAN.md")
  switch (command) {
    case "check":
      return check(app, approved)
    case "read":
      return { code: 0, text: readback(app) }
    case "approve":
      return approve(app, approved)
    case "gaps":
      return {
        code: 0,
        text:
          gaps(app)
            .map((gap) => `${gap.name}  ${gap.thing}/work/${gap.part}.ts`)
            .join("\n") || "The plan needs no code.",
      }
    case "brief":
      return { code: 0, text: brief(app, name ?? "") }
    default:
      return { code: 2, text: usage }
  }
}

async function appIn(file: string): Promise<App | undefined> {
  registerHooks({ resolve: findSource })
  const exported: object = await import(pathToFileURL(file).href)
  return Object.values(exported).find(isApp)
}

type Resolve = NonNullable<Parameters<typeof registerHooks>[0]["resolve"]>

/** Projects with a bundler leave out the ending, or write .js for a .ts file. Node needs the real name. */
function findSource(...[wanted, context, next]: Parameters<Resolve>): ReturnType<Resolve> {
  const names = wanted.startsWith(".")
    ? [wanted, `${wanted}.ts`, wanted.replace(/\.js$/, ".ts"), `${wanted}/index.ts`]
    : [wanted]
  let first: unknown
  for (const name of names) {
    try {
      return next(name, context)
    } catch (error) {
      first ??= error
    }
  }
  throw first
}

function isApp(raw: unknown): raw is App {
  const { name, things, when }: { name?: unknown; things?: unknown; when?: unknown } = Object(raw)
  return typeof name === "string" && typeof things === "object" && Array.isArray(when)
}

function check(app: App, approved: string): Printed {
  const wrong = problems(app)
  if (wrong.length)
    return {
      code: 1,
      text: `The plan for ${app.name} isn't ready:\n${wrong.map((one) => `  - ${one}`).join("\n")}`,
    }
  const shown = relative(process.cwd(), approved)
  if (!existsSync(approved))
    return { code: 1, text: `The plan is sound, but nobody has approved it. Read it, then run typebound approve.` }
  const [before, after] = [readFileSync(approved, "utf8").split("\n"), readback(app).split("\n")]
  const changes = [
    ...before.filter((line) => !after.includes(line)).map((line) => `- ${line}`),
    ...after.filter((line) => !before.includes(line)).map((line) => `+ ${line}`),
  ]
  if (before.join("\n") === after.join("\n"))
    return { code: 0, text: `The plan for ${app.name} is sound and matches ${shown}.` }
  return {
    code: 1,
    text: `The plan changed since it was approved in ${shown}:\n${changes.join("\n") || "The order changed."}`,
  }
}

function approve(app: App, approved: string): Printed {
  const wrong = problems(app)
  if (wrong.length) return { code: 1, text: `Fix these first:\n${wrong.map((one) => `  - ${one}`).join("\n")}` }
  writeFileSync(approved, readback(app))
  return { code: 0, text: `Saved the plan to ${relative(process.cwd(), approved)}.` }
}
