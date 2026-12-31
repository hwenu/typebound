import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable"
import { obj, str } from "@earendil-works/pi-schema"
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { dirname, relative, resolve, sep } from "node:path"
import type { Actor, Live } from "typebound"
import { tools, useTool } from "typebound/agents"
import { factory } from "../app.ts"
import { runChecks, type Repository } from "./repository.ts"

export type Ability = "read" | "write" | "check"
const says = (text: string) => ({ output: [{ type: "text" as const, text }] })

/** What the plan lets this agent do. Nothing here knows about roles or states: the plan does. */
export function planTools(live: Live<typeof factory>, me: Actor): ToolRegistration[] {
  return tools(factory, me).map(({ name, description, inputSchema }) =>
    defineTool({
      name,
      description,
      parameters: inputSchema,
      execute: async (args) => says(JSON.stringify(await useTool(live, me, name, args))),
    }),
  )
}

/** What this agent may do to the code, in its own folder. */
export function codeTools(repository: Repository, path: string, checks: string, can: readonly Ability[]) {
  const read = defineTool({
    name: "read_file",
    description: "Read one file.",
    parameters: obj({ path: str() }),
    replay: "safe",
    execute: async (args) => says(readFileSync(inside(path, args.path), "utf8")),
  })
  const diff = defineTool({
    name: "diff",
    description: "What this change does to main.",
    parameters: obj({}),
    replay: "safe",
    execute: async () => says((await repository.diff(path)) || "Nothing is committed yet."),
  })
  const write = defineTool({
    name: "write_file",
    description: "Write one whole file.",
    parameters: obj({ path: str(), text: str() }),
    replay: "safe",
    async execute(args) {
      const file = inside(path, args.path)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, args.text)
      return says("Written.")
    },
  })
  const commit = defineTool({
    name: "commit",
    description: "Commit everything you wrote. It gives you the commit to hand in.",
    parameters: obj({ message: str() }),
    execute: async (args) => says(await repository.commit(path, args.message)),
  })
  const check = defineTool({
    name: "run_checks",
    description: "Try the checks yourself, before you hand anything in.",
    parameters: obj({}),
    replay: "safe",
    async execute() {
      const { passed, output } = await runChecks(path, checks)
      return says(`${passed ? "They pass." : "They fail."}\n${output}`)
    },
  })
  const all: Record<Ability, ToolRegistration[]> = { read: [read, diff], write: [write, commit], check: [check] }
  return can.flatMap((one) => all[one])
}

/** A path in this folder, and nowhere else, whatever links it goes through. */
function inside(folder: string, path: string) {
  const file = resolve(folder, path)
  let real = file
  while (!existsSync(real)) real = dirname(real)
  const way = relative(realpathSync(folder), realpathSync(real))
  const isOutside = way === ".." || way.startsWith(`..${sep}`)
  const isGit = relative(folder, file).split(sep)[0] === ".git"
  if (isOutside || isGit || relative(folder, file).startsWith(".."))
    throw new Error(`${path} isn't in your folder.`)
  return file
}
