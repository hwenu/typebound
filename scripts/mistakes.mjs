// Prove that TypeScript refuses every mistake in test/mistakes.ts, and nothing else.
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

const file = "test/mistakes.ts"
const lines = readFileSync(file, "utf8").split("\n")
const mistakes = lines.flatMap((line, at) =>
  line.startsWith("// mistake: ") ? [{ says: line.slice(12), line: at + 2 }] : [],
)
const output = check()
const failed = new Map(
  [...output.matchAll(/^(\S+?)\((\d+),\d+\): error (TS\d+): (.*)$/gm)].map(([, path, line, , says]) => [
    `${path}:${line}`,
    says,
  ]),
)

const allowed = mistakes.filter(({ line }) => !failed.has(`${file}:${line}`))
const expected = new Set(mistakes.map(({ line }) => `${file}:${line}`))
const surprises = [...failed].filter(([place]) => !expected.has(place))
for (const { says, line } of allowed) console.error(`Allowed, but shouldn't be (${file}:${line}): ${says}`)
for (const [place, says] of surprises) console.error(`Refused, but shouldn't be (${place}): ${says}`)
if (allowed.length || surprises.length) process.exit(1)
if (process.argv.includes("--show"))
  for (const { says, line } of mistakes) console.log(`${says}\n    ${failed.get(`${file}:${line}`)}`)
console.log(`TypeScript refused all ${mistakes.length} mistakes.`)

function check() {
  try {
    return execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "test", "--pretty", "false"], {
      encoding: "utf8",
    })
  } catch (error) {
    return error.stdout
  }
}
