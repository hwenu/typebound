import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

type Block = { readonly language: string; readonly code: string; readonly note: string; readonly line: number }

/** Every block of code in a page, with the hidden note just above it, if there is one. */
export function blocksIn(page: string): Block[] {
  const text = readFileSync(page, "utf8")
  return [...text.matchAll(/(?:<!-- (.*?) -->\n)?^```(\w+)\n([\s\S]*?)^```$/gm)].map(
    ({ 1: note = "", 2: language = "", 3: code = "", index }) => ({
      note,
      language,
      code,
      line: text.slice(0, index).split("\n").length,
    }),
  )
}

/** Write the files a page describes. "// main.ts, at the end" adds to a file that is already there. */
export function writeFiles(blocks: readonly Block[], folder: string) {
  const files = new Map<string, string>()
  for (const { language, code } of blocks) {
    const [, file, more] = /^\/\/ (\S+\.ts)(, at the end)?\n/.exec(code) ?? []
    if (language !== "ts" || !file) continue
    if (Boolean(more) !== files.has(file))
      throw new Error(`${file} is written twice, or added to before it exists`)
    files.set(file, (files.get(file) ?? "") + code.slice(code.indexOf("\n") + 1) + "\n")
  }
  for (const [file, code] of files) {
    mkdirSync(dirname(join(folder, file)), { recursive: true })
    writeFileSync(join(folder, file), code)
  }
  return files
}
