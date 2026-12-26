import { test } from "node:test"
import { strict as assert } from "node:assert"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkSources } from "../scripts/discipline.mjs"

test("source rules catch nested implementation mistakes", () => {
  const dir = mkdtempSync(join(tmpdir(), "source-check-"))
  try {
    mkdirSync(join(dir, "durable/internal"), { recursive: true })
    const file = join(dir, "durable/internal/worker.ts")
    for (const [code, problem] of [
      ["const port = raw as Port", /assertion/],
      ["const port = raw!", /assertion/],
      ["const port = <Port>raw", /assertion/],
      ["type T = any", /any/],
      ["// @ts-ignore", /suppression/],
      ['import type { Query } from "convex/server"', /Portable/],
      ['export * from "../../convex.js"', /Portable/],
      ['const sdk = import("private-sdk")', /Portable/],
      ["const now = Date.now()", /clock/],
    ]) {
      writeFileSync(file, code)
      assert.throws(() => checkSources(dir), problem, code)
    }
    writeFileSync(file, "export const now = (clock:Clock)=>clock.now()")
    assert.equal(checkSources(dir), 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
