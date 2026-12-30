import { createHash, randomUUID } from "node:crypto"
import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import type { Patch } from "../board/types.ts"

export function openProject(directory: string) {
  const file = join(realpathSync(directory), "composer.js")
  function read() {
    if (realpathSync(file) !== file) throw new Error("Linked files are not editable.")
    return readFileSync(file, "utf8")
  }
  function propose(before: string, after: string): Patch {
    const source = read()
    if (!before.trim() || before === after || source.split(before).length !== 2)
      throw new Error("Choose one unique passage.")
    const next = source.replace(before, () => after)
    return { before, after, version: digest(source) + "." + digest(next) }
  }
  function check(patch: Patch) {
    const source = read()
    const next = source.replace(patch.before, () => patch.after)
    if (digest(source) + "." + digest(next) !== patch.version)
      throw new Error("Source changed. Start a new request.")
    const syntax = spawnSync(process.execPath, ["--input-type=module", "--check"], {
      input: next,
      encoding: "utf8",
    })
    if (syntax.status !== 0 || !next.includes("export function enhance("))
      throw new Error("Composer syntax or export check failed.")
    return next
  }
  function apply(patch: Patch) {
    const [from, to] = patch.version.split(".")
    const current = digest(read())
    if (current === to) return true
    if (current !== from) return false
    const temp = file + "." + randomUUID()
    try {
      writeFileSync(temp, check(patch), { flag: "wx" })
      if (digest(read()) !== from) return false
      renameSync(temp, file)
      return true
    } finally {
      rmSync(temp, { force: true })
    }
  }
  return { read, propose, check, apply }
}
function digest(value: string) {
  return createHash("sha256").update(value).digest("hex")
}
