import { readFileSync } from "node:fs"
import { join } from "node:path"
import { commandLine } from "typebound/cli"
import { factory } from "./app.ts"

// Your side of the factory. Every command here comes from the plan.
const command = commandLine(factory, {
  FACTORY_URL: `http://127.0.0.1:${process.env["PORT"] ?? 4317}`,
  FACTORY_KEY: readFileSync(join(import.meta.dirname, "../.state/owner-key"), "utf8"),
})
const { code, text } = await command(process.argv.slice(2))
console.log(text)
process.exitCode = code
