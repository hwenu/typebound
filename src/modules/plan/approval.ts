import { mark } from "./internal/words.js"

/** One file the plan is made of, named from the folder the plan is in. */
export type Source = { readonly path: string; readonly code: string }

const heading = "## The files behind it"
const fileLine = /^- `(.+)` \[([0-9a-f]{8})\]$/

/**
 * What a person says yes to: the plan in plain English, and a mark for every file it's made of.
 * The words can only name a rule. The files are there to catch a change to anything a rule uses.
 */
export function approval(words: string, sources: readonly Source[]): string {
  const files = sources.map(({ path, code }) => `- \`${path}\` [${mark(code)}]`).sort()
  return [
    words.trimEnd(),
    heading,
    "A change to any of these has to be approved again, even when the words above stay the same.",
    `<details>\n<summary>${files.length} ${files.length === 1 ? "file" : "files"}</summary>`,
    files.join("\n"),
    "</details>\n",
  ].join("\n\n")
}

/** What is different from what was approved, for whoever has to look at it. Null when nothing is. */
export function changedSince(approved: string, now: string): string | null {
  const [before, after] = [parts(approved), parts(now)]
  const files = [
    ...[...after.files].flatMap(([path, code]) => {
      const was = before.files.get(path)
      return was === code ? [] : [`  ${path}${was ? "" : " (new)"}`]
    }),
    ...[...before.files.keys()].filter((path) => !after.files.has(path)).map((path) => `  ${path} (gone)`),
  ]
  if (before.words.join("\n") === after.words.join("\n"))
    return files.length ? `It reads the same, but the code behind it is different in:\n${files.join("\n")}` : null
  const lines = [
    ...before.words.filter((line) => !after.words.includes(line)).map((line) => `- ${line}`),
    ...after.words.filter((line) => !before.words.includes(line)).map((line) => `+ ${line}`),
  ]
  return [
    lines.join("\n") || "The order is different.",
    ...(files.length ? [`Files that are different:\n${files.join("\n")}`] : []),
  ].join("\n\n")
}

function parts(text: string) {
  const lines = text.split(/\r?\n/)
  const end = lines.indexOf(heading)
  const files = new Map<string, string>()
  for (const line of end === -1 ? [] : lines.slice(end)) {
    const [, path, code] = fileLine.exec(line) ?? []
    if (path && code) files.set(path, code)
  }
  return { words: (end === -1 ? lines : lines.slice(0, end)).join("\n").trimEnd().split("\n"), files }
}
