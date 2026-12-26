import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { strict as assert } from "node:assert"

const text = readFileSync("README.md", "utf8")
const blocks = [...text.matchAll(/^```ts\n([\s\S]*?)^```/gm)].map((match) => match[1])
assert.equal(blocks.length, 5)
mkdirSync("test/tutorial", { recursive: true })
writeFileSync("test/tutorial/hello.ts", blocks[0])
writeFileSync("test/tutorial/checkout.ts", blocks.slice(1).join("\n"))
const output = (file) => execFileSync(process.execPath, ["test/tutorial/" + file], { encoding: "utf8" }).trim()
assert.equal(output("hello.ts"), "The Wind in the Willows")
assert.equal(output("checkout.ts"), text.match(/^```text\n([\s\S]*?)^```/m)[1].trim())
console.log("Tutorial: five TypeScript examples executed and output checked.")
