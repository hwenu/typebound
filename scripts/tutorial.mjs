import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { strict as assert } from "node:assert"

const read = (file) => readFileSync(file, "utf8")
const blocks = (text) => [...text.matchAll(/^```ts\n([\s\S]*?)^```/gm)].map((match) => match[1])
const expected = (text) => text.match(/^```text\n([\s\S]*?)^```/m)[1].trim()
const intro = read("README.md")
const host = read("docs/host.md")
const code = blocks(intro)
assert.equal(code.length, 8)
assert.equal(blocks(host).length, 1)
rmSync("test/tutorial", { force: true, recursive: true })
mkdirSync("test/tutorial", { recursive: true })
function example(file, source, answer) {
  const name = "test/tutorial/" + file
  writeFileSync(name, source)
  const output = execFileSync(process.execPath, [name], { encoding: "utf8" }).trim()
  assert.equal(output, answer)
}
example("hello.ts", code[0], "The Wind in the Willows")
example("checkout.ts", code.slice(1, 6).join("\n"), expected(intro) + "\nChoose a different copy.")
example("lifecycle.ts", code[6], "allowed\nillegal")
example("agent.ts", code[7], expected(intro.split("## Give an agent one tool")[1]))
example("retry.ts", blocks(host)[0], expected(host))

const durable = read("docs/durable.md")
example("durable.ts", blocks(durable).join("\n"), expected(durable))
console.log("Executed all six tutorials and verified the output.")
