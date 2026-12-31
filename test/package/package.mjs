// Install the packed library in an empty project, the way somebody else would, and use it there.
import { strict as assert } from "node:assert"
import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const root = resolve(import.meta.dirname, "../..")
const folder = mkdtempSync(join(tmpdir(), "typebound-package-"))
const run = (command, args) => execFileSync(command, args, { cwd: folder, encoding: "utf8" })
const compiler = join(root, "node_modules/typescript/bin/tsc")

try {
  const packing = ["pack", "--ignore-scripts", "--json", "--pack-destination", folder]
  const [packed] = JSON.parse(execFileSync("npm", packing, { cwd: root, encoding: "utf8" }))
  for (const { path } of packed.files)
    assert.match(
      path,
      /^(dist\/.+\.(d\.ts|js)|docs\/.+\.md|examples\/workflow\/.+\.(ts|md)|package\.json|README\.md|LICENSE)$/,
    )

  assert(
    packed.files.some(({ path }) => path === "LICENSE"),
    "nobody may use it without the licence",
  )

  writeFileSync(join(folder, "package.json"), JSON.stringify({ private: true, type: "module" }))
  run("npm", ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", `./${packed.filename}`])
  assert(!existsSync(join(folder, "node_modules/convex")), "it should need nothing else")
  cpSync(join(folder, "node_modules/typebound/examples/workflow"), join(folder, "factory"), { recursive: true })
  cpSync(join(root, "test/package/package-app.ts"), join(folder, "app.ts"))
  cpSync(join(root, "test/package/package-consumer.ts"), join(folder, "consumer.ts"))

  const strict = {
    strict: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    target: "ES2022",
    types: [],
  }
  const ways = {
    // A library built on this one has to be able to write its own .d.ts files.
    node: {
      module: "NodeNext",
      declaration: true,
      emitDeclarationOnly: true,
      outDir: "types",
      rewriteRelativeImportExtensions: true,
    },
    bundler: { module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true },
  }
  for (const [name, options] of Object.entries(ways)) {
    const files = name === "node" ? ["app.ts"] : ["app.ts", "consumer.ts"]
    const config = { compilerOptions: { ...strict, lib: ["ES2022", "DOM"], ...options }, files }
    writeFileSync(join(folder, `tsconfig.${name}.json`), JSON.stringify(config))
    typeCheck(`tsconfig.${name}.json`)
  }
  assert.doesNotMatch(readFileSync(join(folder, "types/app.d.ts"), "utf8"), /node_modules|typebound\/dist\//)
  assert.equal(run(process.execPath, ["app.ts"]).trim(), "approved, and BudgetSpent the next time")
  assert.match(run("npx", ["--no-install", "typebound", "check", "factory/app.ts"]), /sound and matches/)
  console.log(`${packed.filename} is ${Math.round(packed.size / 1000)} kB and works in an empty project.`)
} finally {
  rmSync(folder, { recursive: true, force: true })
}

function typeCheck(config) {
  const { stdout } = spawnSync(process.execPath, [compiler, "-p", config, "--pretty", "false"], {
    cwd: folder,
    encoding: "utf8",
  })
  assert.equal(stdout, "", `${config}:\n${stdout}`)
}
