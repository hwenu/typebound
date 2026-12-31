import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync } from "node:fs"
import { join } from "node:path"

/** A small repository with a real bug in it: splitting a bill loses cents. */
export function demoRepository(dir: string) {
  const bare = join(dir, "bills.git")
  if (existsSync(bare)) return bare
  const work = join(dir, "bills")
  mkdirSync(dir, { recursive: true })
  cpSync(join(import.meta.dirname, "../demo"), work, { recursive: true })
  const git = (...args: string[]) => execFileSync("git", args, { cwd: work, stdio: "pipe" })
  git("init", "--quiet", "--initial-branch", "main")
  git("add", "--all")
  git("-c", "user.name=you", "-c", "user.email=you@localhost", "commit", "--quiet", "--message", "Split bills")
  git("clone", "--quiet", "--bare", ".", bare)
  return bare
}

const everything: readonly ("stuck" | "approval" | "merged")[] = ["stuck", "approval", "merged"]
export const demoBoard = {
  name: "Bills",
  goal: "Splitting a bill must never lose a cent.",
  manager: "manager",
  tellMe: everything,
  limit: 10,
}
