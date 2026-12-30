import assert from "node:assert/strict"
import { execFile, execFileSync, spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { after, test } from "node:test"
import { promisify } from "node:util"
import { blocksIn, serving, writeFiles } from "./support/readme.ts"

const root = resolve(import.meta.dirname, "..")
const pages = ["README.md", ...readdirSync("docs").map((name) => `docs/${name}`)]
const folders = new Map(pages.map((page) => [page, mkdtempSync(join(import.meta.dirname, "copy-"))]))
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })))

/** Ids are different every time, so the pages show … instead. */
const steady = (text: string) => text.replaceAll(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "…").trimEnd()

/** Headings as GitHub links to them. */
const headingsIn = (page: string) =>
  [...readFileSync(page, "utf8").matchAll(/^#+ (.*)$/gm)].map(([, words = ""]) =>
    words
      .toLowerCase()
      .replaceAll(/[^\w\s-]/g, "")
      .replaceAll(" ", "-"),
  )

for (const [page, folder] of folders) {
  const blocks = blocksIn(page)
  // The deeper pages carry on from the full example.
  if (page !== "README.md" && page !== "docs/tutorial.md")
    cpSync("test/fixtures/factory", join(folder, "factory"), { recursive: true })
  const files = writeFiles(blocks, folder)

  test(`${page}: every piece of code is a file here, or copied from the example`, () => {
    for (const { language, code, note, line } of blocks) {
      if (language !== "ts") continue
      const source = /^from: (.*)$/.exec(note)?.[1]
      if (source)
        assert.ok(readFileSync(source, "utf8").includes(code), `${page}:${line} isn't what ${source} says`)
      else assert.match(code, /^\/\/ \S+\.ts/, `${page}:${line} doesn't say which file it is`)
    }
  })

  test(`${page}: the files type-check`, () => {
    if (!files.size) return
    const config = {
      extends: "../../examples/tsconfig.json",
      compilerOptions: { noUnusedLocals: false },
      include: ["."],
    }
    writeFileSync(join(folder, "tsconfig.json"), JSON.stringify(config))
    const { stdout } = spawnSync(
      process.execPath,
      [join(root, "node_modules/typescript/bin/tsc"), "-p", folder, "--pretty", "false"],
      { encoding: "utf8" },
    )
    assert.equal(stdout, "")
  })

  test(`${page}: what it says is printed is what gets printed`, () => {
    const printed = new Map<string, string[]>()
    for (const { note, code } of blocks) {
      const file = /^prints: (.*)$/.exec(note)?.[1]
      if (file) printed.set(file, [...(printed.get(file) ?? []), code])
    }
    for (const [file, outputs] of printed) {
      const said = execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", file], {
        cwd: folder,
        encoding: "utf8",
      })
      assert.equal(steady(said), outputs.join("").trimEnd(), `${page}: ${file}`)
    }
  })

  test(`${page}: the commands say what it shows`, () => {
    for (const { language, code, note } of blocks) {
      if (language !== "console" || note) continue
      const [command = "", ...shown] = code.split("\n")
      const words = command
        .replace("$ npx typebound", `$ node ${join(root, "dist/main.js")}`)
        .split(" ")
        .slice(2)
      const { stdout } = spawnSync(process.execPath, words, { cwd: folder, encoding: "utf8" })
      const parts = shown
        .join("\n")
        .split(/^…$/m)
        .map((part) => part.trim())
        .filter(Boolean)
      if (parts.length === 1 && !shown.includes("…")) assert.equal(stdout.trimEnd(), parts[0], command)
      else for (const part of parts) assert.ok(stdout.includes(part), `${command} doesn't say:\n${part}`)
    }
  })

  test(`${page}: its server starts, and the commands that need it work`, async () => {
    if (!files.has("server.ts")) return
    await serving(folder, async (url) => {
      const key = { authorization: "Bearer ada-key" }
      const plan = { headers: key, body: JSON.stringify({ input: { title: "Add search", budget: 500 } }) }
      const statuses = ["POST", "DELETE"].map(
        async (method) => (await fetch(`${url}/task/plan`, { ...plan, method })).status,
      )
      assert.deepEqual(await Promise.all(statuses), [200, 400])
      for (const { language, code, note } of blocks) {
        if (language !== "console" || note !== "with: server.ts") continue
        const lines = code.replaceAll("http://localhost:3000", url).split("\n")
        const typed = lines.filter((line) => line.startsWith("$ ")).map((line) => line.slice(2))
        const { stdout } = await promisify(execFile)("sh", ["-c", typed.join("\n")], { cwd: folder })
        assert.equal(
          steady(stdout),
          lines
            .filter((line) => !line.startsWith("$ "))
            .join("\n")
            .trimEnd(),
        )
      }
    })
  })

  test(`${page}: every link goes somewhere`, () => {
    const words = readFileSync(page, "utf8").replaceAll(/```[\s\S]*?```/g, "")
    for (const [, link = ""] of words.matchAll(/\]\(([^)]+)\)/g)) {
      if (link.startsWith("http")) continue
      const [file, heading] = link.split("#")
      const target = file ? join(dirname(page), file) : page
      assert.ok(existsSync(target), `${page} links to ${link}, which isn't there`)
      if (heading)
        assert.ok(headingsIn(target).includes(heading), `${page} links to ${link}, and there is no such heading`)
    }
  })
}
