#!/usr/bin/env node
import { okSync } from "#modules/result/service.js"
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { registerHooks } from "node:module"
import { dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { App } from "#modules/language/service.js"
import { approval, changedSince } from "#modules/plan/approval.js"
import { brief, gaps, problems, readback } from "#modules/plan/service.js"

const usage = `typebound check <app file>          Is the plan sound, and still the one that was approved?
typebound read <app file>           Print the plan in plain English.
typebound approve <app file>        Save it as PLAN.md. This is a person's job.
typebound gaps <app file>           List the code the plan still needs.
typebound brief <app file> <name>   Print what one agent needs to write one piece.`

type Printed = { code: number; text: string }

/** The project's own files that the plan is made of. Installed packages have your lockfile. */
const loaded = new Set<string>()

process.exitCode = await main(process.argv.slice(2))

async function main([command, file, name]: string[]): Promise<number> {
  const { code, text } =
    command && file ? await run(command, resolve(file), name) : { code: command ? 2 : 0, text: usage }
  console[code ? "error" : "log"](text)
  return code
}

async function run(command: string, given: string, name: string | undefined): Promise<Printed> {
  if (!existsSync(given)) return { code: 2, text: `There is no file at ${given}.` }
  // Node loads files by their real path, so a plan reached through a link has to be compared by its own.
  const file = realpathSync(given)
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
            .map((gap) => `${gap.name}  work.ts`)
            .join("\n") || "The plan needs no code.",
      }
    case "brief":
      return { code: gaps(app).some((gap) => gap.name === name) ? 0 : 2, text: brief(app, name ?? "") }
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
    const resolved = okSync(() => {
      const found = next(name, context)
      if (isProjectFile(found.url)) loaded.add(fileURLToPath(found.url))
      return found
    })
    if (resolved.ok) return resolved.value
    first ??= resolved.error
  }
  throw first
}

function isProjectFile(url: string) {
  const library = pathToFileURL(import.meta.dirname + sep).href
  return url.startsWith("file:") && !url.includes("/node_modules/") && !url.startsWith(library)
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
  const changes = changedSince(readFileSync(approved, "utf8"), asApproved(app, approved))
  return changes
    ? { code: 1, text: `The plan changed since it was approved in ${shown}.\n\n${changes}` }
    : { code: 0, text: `The plan for ${app.name} is sound and matches ${shown}.` }
}

function approve(app: App, approved: string): Printed {
  const wrong = problems(app)
  if (wrong.length) return { code: 1, text: `Fix these first:\n${wrong.map((one) => `  - ${one}`).join("\n")}` }
  writeFileSync(approved, asApproved(app, approved))
  return { code: 0, text: `Saved the plan to ${relative(process.cwd(), approved)}.` }
}

function asApproved(app: App, approved: string): string {
  const sources = [...loaded].map((file) => ({
    path: relative(dirname(approved), file).replaceAll(sep, "/"),
    code: readFileSync(file, "utf8"),
  }))
  return approval(readback(app), sources)
}
