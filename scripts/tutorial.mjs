import { writeFileSync, mkdirSync, rmSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { strict as assert } from "node:assert"
import { tutorials } from "./examples.mjs"

rmSync("test/tutorial", { force: true, recursive: true })
mkdirSync("test/tutorial", { recursive: true })
const examples = tutorials(".")
for (const [file, source, answer] of examples) {
  const name = "test/tutorial/" + file
  writeFileSync(name, source)
  const output = execFileSync(process.execPath, [name], { encoding: "utf8" }).trim()
  assert.equal(output, answer, file)
}
console.log("Executed all", examples.length, "tutorials and verified the output.")
