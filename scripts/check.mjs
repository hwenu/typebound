import ts from "typescript"
import { readFileSync, writeFileSync, readdirSync } from "node:fs"
import { strict as assert } from "node:assert"
import { execFileSync } from "node:child_process"
import { posix } from "node:path"
import "./tutorial.mjs"

const read = (file) => readFileSync(file, "utf8")
const files = [
  "README.md",
  ...readdirSync("docs")
    .filter((f) => f.endsWith(".md"))
    .map((f) => "docs/" + f),
]
const links = new Map()
const anchors = new Set()
for (const file of files) {
  const text = read(file)
  anchors.add(file)
  for (const [, heading] of text.matchAll(/^#+ (.+)$/gm)) {
    const slug = heading
      .toLowerCase()
      .replace(/[^a-z0-9 -]/g, "")
      .replace(/ /g, "-")
    anchors.add(file + "#" + slug)
  }
  for (const link of text.matchAll(/\]\(([^)]+)\)/g)) {
    if (link[1].startsWith("https://")) continue
    const [page, anchor] = link[1].split("#")
    links.set((page ? posix.join(posix.dirname(file), page) : file) + (anchor ? "#" + anchor : ""), file)
  }
  if (file !== "README.md") {
    let n = 0
    for (const [, lang, block] of text.matchAll(/^```(\w+)\n([\s\S]*?)^```/gm)) {
      if (["text", "sh"].includes(lang) || file === "docs/host.md") continue
      assert.equal(lang, "ts")
      writeFileSync("test/tutorial/" + posix.basename(file) + "-" + n++ + ".ts", block)
    }
  }
}
for (const [target, from] of links) assert(anchors.has(target), from + " links to missing " + target)

const entryPoints = ["dist/index.d.ts", "dist/convex.d.ts"]
const api = ts.createProgram(entryPoints, { module: ts.ModuleKind.NodeNext, skipLibCheck: true })
const checker = api.getTypeChecker()
const exports = entryPoints.flatMap((p) =>
  checker.getExportsOfModule(checker.getSymbolAtLocation(api.getSourceFile(p))).map((x) => x.name),
)
const reference = read("docs/reference.md")
const headings = [...reference.matchAll(/^## (.+)$/gm)].map((m) => m[1])
assert.deepEqual(headings.sort(), exports.sort(), "reference headings must cover every package export")
for (const section of reference.split(/^## /m).slice(1))
  assert(section.includes("../README.md#"), "missing tutorial link: " + section.split("\n")[0])
for (const name of readdirSync("src").filter((f) => f.endsWith(".ts"))) {
  const file = ts.createSourceFile(name, read("src/" + name), ts.ScriptTarget.Latest, true)
  function visit(node) {
    if (
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node) ||
      node.kind === ts.SyntaxKind.AnyKeyword
    )
      throw Error("Unchecked type assertion or any in " + name + " at " + node.getStart())
    ts.forEachChild(node, visit)
  }
  visit(file)
  assert(!/@ts-(expect-error|ignore|nocheck)/.test(file.text), "Type-check suppression in " + name)
}
console.log(
  "Checked",
  exports.length,
  "documented exports,",
  links.size,
  "internal links, and source type discipline.",
)
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "test"], { stdio: "inherit" })
