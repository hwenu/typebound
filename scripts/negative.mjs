import { strict as assert } from "node:assert"
import ts from "typescript"
import { resolve, relative } from "node:path"

// Verify every expected-error line independently. Never alter the working files.
const file = ts.readConfigFile("test/tsconfig.json", ts.sys.readFile)
const { fileNames, options } = ts.parseJsonConfigFileContent(file.config, ts.sys, resolve("test"))
const inputs = new Map()
const locations = new Set()
for (const name of fileNames) {
  const source = ts.sys.readFile(name)
  if (!source.includes("@ts-expect-error")) continue
  inputs.set(resolve(name), source.replaceAll("@ts-expect-error", "expected failure"))
  source.split("\n").forEach((line, index) => {
    if (line.includes("@ts-expect-error")) locations.add(relative(".", name) + ":" + (index + 2))
  })
}
assert(locations.size > 0)
const host = ts.createCompilerHost(options)
const read = host.readFile
host.readFile = (name) => inputs.get(resolve(name)) ?? read(name)
const program = ts.createProgram({ rootNames: fileNames, options, host })
const actual = new Set()
for (const problem of ts.getPreEmitDiagnostics(program)) {
  if (!problem.file || problem.start === undefined)
    throw Error(ts.flattenDiagnosticMessageText(problem.messageText, "\n"))
  actual.add(
    relative(".", problem.file.fileName) +
      ":" +
      (problem.file.getLineAndCharacterOfPosition(problem.start).line + 1),
  )
}
assert.deepEqual(
  [...actual].sort(),
  [...locations].sort(),
  "Unsafe examples must fail at exactly the declared source lines",
)
console.log("Verified", actual.size, "negative compiler locations without suppressions.")
