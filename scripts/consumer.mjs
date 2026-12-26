import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, copyFileSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { strict as assert } from "node:assert"
import { tutorials } from "./examples.mjs"
import { checkAgent } from "./agent.mjs"

const dir = mkdtempSync(join(tmpdir(), "typebound-example-"))
try {
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", dir], { encoding: "utf8" }),
  )
  for (const { path } of packed.files)
    assert(/^(dist\/.*\.(d\.ts|js)|package\.json|README\.md|docs\/.+\.md)$/.test(path), path)
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }))
  const run = (command, args) => execFileSync(command, args, { cwd: dir, stdio: "inherit" })
  run("npm", ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "./" + packed.filename])
  assert(!existsSync(join(dir, "node_modules/convex")))
  const examples = tutorials(join(dir, "node_modules/typebound"))
  for (const [file, source] of examples) writeFileSync(join(dir, file), source)
  run(process.execPath, [
    resolve("node_modules/typescript/bin/tsc"),
    "--strict",
    "--noEmit",
    "--target",
    "ES2022",
    "--module",
    "NodeNext",
    ...examples.map(([file]) => file),
  ])
  // A downstream library must be able to re-export inferred actions and jobs in its .d.ts.
  for (const file of ["types.ts", "reexport.ts"]) copyFileSync(join("test", file), join(dir, file))
  run(process.execPath, [
    resolve("node_modules/typescript/bin/tsc"),
    "--strict",
    "--target",
    "ES2022",
    "--module",
    "NodeNext",
    "--declaration",
    "--emitDeclarationOnly",
    "types.ts",
    "reexport.ts",
  ])
  run(process.execPath, ["reexport.ts"])
  for (const [file, , answer] of examples) {
    const output = execFileSync(process.execPath, [file], { cwd: dir, encoding: "utf8" }).trim()
    assert.equal(output, answer, file + " output from the packed library")
    if (file === "agent.ts") await checkAgent(join(dir, file))
  }
  console.log(packed.filename, packed.size, "bytes. Verified in an empty project without Convex.")
} finally {
  rmSync(dir, { recursive: true, force: true })
}
