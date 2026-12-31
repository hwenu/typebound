import { execFile, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { promisify } from "node:util"
import { noAnswer, refused, worked, type Ending } from "typebound"

const run = promisify(execFile)
/** Code an agent wrote gets no keys of yours. This is not a sandbox: it still runs as you. */
const environment = { PATH: process.env["PATH"], HOME: process.env["HOME"], CI: "1" }
const author = ["-c", "user.name=factory", "-c", "user.email=factory@localhost"]

export type Repository = Awaited<ReturnType<typeof openRepository>>

/** The factory's own clone. It only ever reaches yours by pushing an approved commit to one branch. */
export async function openRepository(from: string, branch: string, dir: string) {
  const home = join(dir, "repository")
  const main = `origin/${branch}`
  if (!existsSync(home)) await run("git", ["clone", "--quiet", "--no-checkout", from, home])

  // Git locks its files, so one command at a time.
  let last: Promise<unknown> = Promise.resolve()
  function git(where: string, ...args: string[]): Promise<string> {
    const next = last.then(async () => (await run("git", args, { cwd: where, maxBuffer: 1 << 26 })).stdout.trim())
    last = next.catch(() => undefined)
    return next
  }
  const says = (where: string, ...args: string[]) =>
    git(where, ...args).then(
      () => true,
      () => false,
    )
  const fetch = () => git(home, "fetch", "--quiet", "origin")
  const isIn = (commit: string, other: string) => says(home, "merge-base", "--is-ancestor", commit, other)

  async function folder(name: string, at: string) {
    const path = join(dir, "work", name)
    mkdirSync(join(dir, "work"), { recursive: true })
    if (!existsSync(path)) await git(home, "worktree", "add", "--quiet", "--detach", path, at)
    return path
  }

  /** A change's own folder, with the newest main in it. The same request never disturbs work in progress. */
  async function toBuild(change: string, request: string) {
    await fetch()
    const path = await folder(change, main)
    const marker = `${path}.request`
    if (existsSync(marker) && readFileSync(marker, "utf8") === request) return path
    const fits = await says(path, ...author, "merge", "--quiet", "--no-edit", main)
    if (!fits) await git(path, "reset", "--quiet", "--hard", main)
    writeFileSync(marker, request)
    return path
  }

  async function toReview(change: string, commit: string) {
    const path = await folder(`${change}-review`, commit)
    await git(path, "checkout", "--quiet", "--detach", "--force", commit)
    return path
  }

  async function commit(path: string, message: string) {
    await git(path, "add", "--all")
    await git(path, ...author, "commit", "--quiet", "--message", message)
    return git(path, "rev-parse", "HEAD")
  }

  const diff = (path: string) => git(path, "diff", `${main}...HEAD`)

  /** Only a commit the factory has, never a branch name or an option. */
  const has = async (commit: string) =>
    /^[0-9a-f]{40}$/.test(commit) && (await says(home, "cat-file", "-e", `${commit}^{commit}`))

  async function check(commit: string, command: string, key: string, signal: AbortSignal): Promise<Ending<{}>> {
    if (!(await has(commit)))
      return refused(`There is no commit ${commit}. Hand in the full id that commit gives you.`)
    const path = await folder(`checks-${key}`, commit)
    const { passed, output } = await runChecks(path, command, signal)
    if (signal.aborted) return noAnswer()
    await git(home, "worktree", "remove", "--force", path)
    return passed ? worked() : refused(output)
  }

  /** What was checked is exactly what lands, so main may not have moved in the meantime. */
  async function land(commit: string): Promise<Ending<{}>> {
    await fetch()
    if (await isIn(commit, main)) return worked()
    if (!(await isIn(main, commit)))
      return refused("main has moved on since this was checked. Build it again on the newest main.")
    const pushed = await says(home, "push", "--quiet", "origin", `${commit}:refs/heads/${branch}`)
    if (pushed) return worked()
    await fetch()
    return (await isIn(commit, main)) ? worked() : refused("The repository didn't accept the push.")
  }

  async function landed(commit: string): Promise<Ending<{}>> {
    await fetch()
    return (await isIn(commit, main)) ? worked() : noAnswer()
  }

  return { toBuild, toReview, commit, diff, check, land, landed }
}

/** Run the checks in a folder, and keep the end of what they printed. */
export function runChecks(path: string, command: string, signal?: AbortSignal) {
  return new Promise<{ passed: boolean; output: string }>((resolve) => {
    const child = spawn(command, { cwd: path, shell: true, env: environment, ...(signal && { signal }) })
    let output = ""
    const keep = (part: Buffer) => (output = (output + part.toString()).slice(-4_000))
    child.stdout.on("data", keep)
    child.stderr.on("data", keep)
    child.on("error", (error) => resolve({ passed: false, output: `${output}\n${error.message}` }))
    child.on("close", (code) => resolve({ passed: code === 0, output: output || `It ended with ${code}.` }))
  })
}
