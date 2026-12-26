import { execFileSync } from "node:child_process"
import { strict as assert } from "node:assert"
import { createHash } from "node:crypto"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const checksum = "ccf3ae1da6f4025f318996d1ecd0deeb81ce0f0204d9c013d233a4c54f782eba"
const url = "https://github.com/hwenu/typebound/releases/download/v0.2.0/typebound-0.2.0.tgz"
const root = resolve(import.meta.dirname, "../..")
const dir = mkdtempSync(join(tmpdir(), "typebound-stress-"))
const opts = { cwd: dir, stdio: "inherit", timeout: 360000 }
try {
  const old = join(dir, "baseline.tgz")
  if (process.env.TYPEBOUND_BASELINE) cpSync(process.env.TYPEBOUND_BASELINE, old)
  else execFileSync("curl", ["-fsSL", "--retry", "3", "--max-time", "60", "-o", old, url], opts)
  assert.equal(
    createHash("sha256").update(readFileSync(old)).digest("hex"),
    checksum,
    "Unexpected baseline package",
  )
  mkdirSync(join(dir, "baseline"))
  execFileSync("tar", ["-xzf", old, "-C", "baseline"], opts)
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module", private: true }))
  const [pkg] = JSON.parse(
    execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", dir], {
      cwd: root,
      encoding: "utf8",
    }),
  )
  console.log("Candidate", pkg.filename, pkg.integrity, "against 0.2.0", checksum)
  execFileSync(
    "npm",
    ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "./" + pkg.filename],
    opts,
  )
  for (const file of ["model.ts", "bench.mjs"]) {
    cpSync(join(import.meta.dirname, file), join(dir, file))
    execFileSync(process.execPath, ["--expose-gc", file], opts)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
