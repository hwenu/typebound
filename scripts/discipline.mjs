import ts from "typescript"
import { readFileSync, readdirSync } from "node:fs"
import { posix } from "node:path"

function check(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  const portable = path !== "convex.ts" && !path.startsWith("convex/")
  if (/@ts-(expect-error|ignore|nocheck)/.test(source)) throw Error("Type-check suppression in " + path)
  function visit(node) {
    function reject(reason) {
      throw Error(reason + " in " + path + " at " + (file.getLineAndCharacterOfPosition(node.getStart()).line + 1))
    }
    if (
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node) ||
      node.kind === ts.SyntaxKind.AnyKeyword
    )
      reject("Unchecked type assertion or any")
    if (ts.isIdentifier(node) && node.text === "Date") reject("Use the host clock")
    if (
      ts.isStringLiteral(node) &&
      (ts.isImportDeclaration(node.parent) ||
        ts.isExportDeclaration(node.parent) ||
        (ts.isLiteralTypeNode(node.parent) && ts.isImportTypeNode(node.parent.parent)) ||
        (ts.isCallExpression(node.parent) &&
          (node.parent.expression.kind === ts.SyntaxKind.ImportKeyword ||
            node.parent.expression.getText() === "require")))
    ) {
      const target = node.text.startsWith(".") ? posix.join(posix.dirname(path), node.text) : node.text
      if (portable && (!node.text.startsWith(".") || /^convex([./]|$)/.test(target)))
        reject("Portable code must import only local portable modules")
      if (!node.text.startsWith(".") && !/^convex\//.test(target)) reject("Unexpected runtime dependency")
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
}

export function checkSources(root) {
  const files = readdirSync(root, { recursive: true }).filter((path) => path.endsWith(".ts"))
  for (const path of files) check(path, readFileSync(posix.join(root, path), "utf8"))
  return files.length
}
