// Run only the packed distribution in a new project, including generated component references.
import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { adapterExamples } from "../../scripts/examples.mjs"
import pkg from "../../package.json" with { type: "json" }

const root = resolve(import.meta.dirname, "../..")
const dir = mkdtempSync(join(tmpdir(), "typebound-desk-"))
const home = join(dir, "home")
const options = { cwd: dir, stdio: "inherit", timeout: 180_000 }

try {
  cpSync(join(import.meta.dirname, "app"), dir, { recursive: true })
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", dir], { cwd: root }),
  )
  console.log("Testing", packed.filename, packed.integrity)
  const { convex, typescript, "@types/node": node } = pkg.devDependencies
  const manifest = {
    name: "print-desk",
    type: "module",
    private: true,
    dependencies: { convex, typebound: "file:" + packed.filename },
    devDependencies: { typescript, "@types/node": node },
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest))
  execFileSync("npm", ["install", "--prefer-offline", "--no-audit", "--no-fund", "--ignore-scripts"], options)
  for (const [file, source] of adapterExamples(join(dir, "node_modules/typebound")))
    writeFileSync(join(dir, "convex", file), source)
  execFileSync(process.execPath, ["memory.ts"], options)

  const consumer = ["types.ts", "reexport.ts", "convex.test.ts", "durable.test.ts"]
  for (const file of consumer) cpSync(join(root, "test", file), join(dir, file))
  execFileSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc",
      "--ignoreConfig",
      "--strict",
      "--target",
      "ES2022",
      "--module",
      "NodeNext",
      "--types",
      "node",
      "--declaration",
      "--emitDeclarationOnly",
      "--outDir",
      "api",
      ...consumer,
    ],
    options,
  )
  console.log("Verified installed declarations with the Convex peer.")

  // A clean HOME and environment keep this proof independent of any signed-in Convex project.
  const env = {
    HOME: home,
    PATH: dirname(process.execPath) + ":" + process.env.PATH,
    CONVEX_AGENT_MODE: "anonymous",
    CONVEX_TMPDIR: dir,
  }
  const args = ["node_modules/convex/bin/main.js", "dev", "--once", "--tail-logs", "disable"]
  const cache = process.env.TYPEBOUND_CONVEX_BINARIES
  mkdirSync(join(home, ".cache/convex"), { recursive: true })
  if (cache) {
    const version = readdirSync(cache)
      .filter((name) => name.startsWith("precompiled-"))
      .sort()
      .at(-1)
    if (!version) throw Error("No local Convex backend in TYPEBOUND_CONVEX_BINARIES")
    symlinkSync(resolve(cache), join(home, ".cache/convex/binaries"), "dir")
    args.push("--local-backend-version", version)
  }
  for (const name of ["proof:check", "proof:restart"])
    execFileSync(process.execPath, [...args, "--run", name], { ...options, env })
  execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit"], options)
  console.log(packed.filename, "passed in memory and on local Convex, including a restart.")
} finally {
  rmSync(dir, { recursive: true, force: true })
}
