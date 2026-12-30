// Run the packed library on a real Convex backend, in a clean project with a clean home folder.
import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import pkg from "../package.json" with { type: "json" }

const root = resolve(import.meta.dirname, "..")
const folder = mkdtempSync(join(tmpdir(), "typebound-convex-"))
const options = { cwd: folder, stdio: "inherit", timeout: 180_000 }

try {
  cpSync(join(root, "test/proof"), folder, { recursive: true })
  cpSync(join(root, "test/fixtures/factory"), join(folder, "factory"), { recursive: true })
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", folder], {
      cwd: root,
      encoding: "utf8",
    }),
  )
  const { convex, typescript, "@types/node": node } = pkg.devDependencies
  const project = {
    name: "proof",
    type: "module",
    private: true,
    dependencies: { convex, typebound: `file:${packed.filename}` },
    devDependencies: { typescript, "@types/node": node },
  }
  writeFileSync(join(folder, "package.json"), JSON.stringify(project))
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts"], options)
  execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "convex"], options)
  if (!process.argv.includes("--types-only")) proveOn(packed.filename)
} finally {
  rmSync(folder, { recursive: true, force: true })
}

function proveOn(library) {
  const home = join(folder, "home")
  mkdirSync(home)
  const env = {
    HOME: home,
    PATH: `${dirname(process.execPath)}:${process.env.PATH}`,
    CONVEX_AGENT_MODE: "anonymous",
    CONVEX_TMPDIR: folder,
  }
  const dev = [
    "node_modules/convex/bin/main.js",
    "dev",
    "--once",
    "--tail-logs",
    "disable",
    "--run",
    "proof:check",
  ]
  execFileSync(process.execPath, dev, { ...options, env })
  console.log(`${library} passed on a real Convex backend.`)
}
