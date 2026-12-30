// Hold the library's own code to the rules it holds everybody else to.
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import ts from "typescript"

/** Convex's own types for "any table" and "any validator" need it. */
const mayUseAny = ["src/convex/store.ts", "src/convex/tables.ts"]
const files = readdirSync("src", { recursive: true })
  .map((name) => join("src", name))
  .filter((name) => name.endsWith(".ts"))
const found = files.flatMap(problemsIn)
for (const problem of found) console.error(problem)
if (found.length) process.exit(1)
console.log(`${files.length} source files: no any, no casts, no bare errors.`)

function problemsIn(file) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)
  const problems = []
  const say = (node, words) =>
    problems.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${words}`)

  function visit(node) {
    if (node.kind === ts.SyntaxKind.AnyKeyword && !mayUseAny.includes(file)) say(node, "uses any")
    if (ts.isAsExpression(node) && node.type.getText() !== "const") say(node, "casts with as")
    if (ts.isNonNullExpression(node)) say(node, "casts with !")
    if (ts.isNewExpression(node) && node.expression.getText() === "Error") say(node, "makes a bare Error")
    ts.forEachChild(node, visit)
  }

  visit(source)
  return problems
}
