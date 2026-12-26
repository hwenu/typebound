import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { join } from "node:path"

function page(root, file) {
  const source = readFileSync(join(root, file), "utf8")
  const blocks = [...source.matchAll(/^```(\w+)\n([\s\S]*?)^```/gm)]
  assert.equal(blocks.length * 2, source.match(/^```/gm)?.length ?? 0, file + " has an unclosed fence")
  for (const [, kind] of blocks) assert(["ts", "sh", "text"].includes(kind), file + " has an untested language")
  const snippets = (kind) => blocks.filter(([_, lang]) => lang === kind).map(([, , text]) => text)
  return { ts: snippets("ts"), output: snippets("text").map((s) => s.trim()), commands: snippets("sh") }
}

// Read again after installation. A packaged tutorial can fail independently of the development copy.
export function tutorials(root) {
  const intro = page(root, "README.md")
  const code = intro.ts
  assert.equal(code.length, 9, "Register all README snippets here")
  assert.equal(intro.output.length, 3)
  const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version
  assert.deepEqual(intro.commands, ["npm install ./typebound-" + version + ".tgz\n"])
  const programs = [
    ["hello.ts", code[0], "The Wind in the Willows"],
    ["checkout.ts", code.slice(1, 6).join("\n"), intro.output[0] + "\nChoose a different copy."],
    ["lifecycle.ts", code[6], "allowed\nillegal"],
    ["agent.ts", code[7], intro.output[1]],
    ["inspect.ts", code[8], intro.output[2]],
  ]
  for (const [file, doc] of [
    ["retry", "host"],
    ["durable", "durable"],
    ["catalogue", "reference"],
  ]) {
    const part = page(root, "docs/" + doc + ".md")
    assert.equal(part.ts.length, 1, "Register all snippets in " + doc)
    assert.equal(part.output.length, 1)
    assert.equal(part.commands.length, 0)
    programs.push([file + ".ts", part.ts[0], part.output[0]])
  }
  return programs
}

export function adapterExamples(root) {
  const doc = page(root, "docs/convex.md")
  assert.equal(doc.ts.length, 3, "Register all adapter snippets")
  assert.equal(doc.commands.length, 1)
  assert.equal(doc.output.length, 0)
  assert.deepEqual(doc.commands[0].trim().split("\n"), [
    `npx convex run desk:check '{"input":{"label":"  "}}'`,
    `npx convex run desk:size '{"input":{"label":"Rivers"}}'`,
  ])
  return [
    ["desk.ts", doc.ts[0]],
    ["catalogue.ts", doc.ts[1]],
    ["convex.config.ts", doc.ts[2]],
  ]
}
