// One fault per disposable copy. A syntax error or a crash cannot stand in for a failed assertion.
import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { cpSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"

const cases = [
  ["runtime", "if (prior) {", "if (false) {", "runtime.test.mjs", "receipt written twice"],
  ["runtime", "prior.terms !== terms", "false", "memory", "changed refusal"],
  ["runtime", "scope: prior.scope", "scope: base.scope", "memory", "recorded scope"],
  ["testing", "const draft = structuredClone(state)", "const draft = state", "memory", "business writes"],
  ["durable/delivery", "row.tries !== attempt", "false", "memory", "stale report"],
  ["durable/delivery", "row.at > now", "row.at >= now", "memory", "first retry"],
  [
    "durable/carriers",
    "job.payload.parse(delivery.payload)",
    "delivery.payload",
    "durable.test.ts",
    "Missing expected rejection",
  ],
  ["runtime", "if (!effects.some", "if (false && !effects.some", "runtime.test.mjs", "Missing expected rejection"],
]
const dir = mkdtempSync(join(tmpdir(), "typebound-mutations-"))
try {
  for (const file of ["package.json", "dist", "test/proof/app", "test/durable.test.ts", "test/runtime.test.mjs"])
    cpSync(file, join(dir, file), { recursive: true })
  for (const [file, from, to, target, expected] of cases) {
    const path = join(dir, "dist", file + ".js")
    const original = readFileSync(path, "utf8")
    assert.equal(original.split(from).length, 2, "Expected one mutation site for " + from)
    writeFileSync(path, original.replace(from, to))
    const args =
      target === "memory" ? ["test/proof/app/memory.ts"] : ["--test", "--test-reporter=tap", "test/" + target]
    const result = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", timeout: 30000 })
    writeFileSync(path, original)
    const output = result.stdout + result.stderr
    assert.equal(result.status, 1, output)
    assert.ok(output.includes(expected), output)
    console.log("Detected", file, expected)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
