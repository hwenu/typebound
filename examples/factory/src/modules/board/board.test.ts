import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openBoard } from "./service.ts"
import { crew } from "../crew/service.ts"
import { openProject } from "../project/service.ts"

test("a Pi proposal survives restart, requires approval and cannot overwrite a later edit", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ag-chat-"))
  const path = join(dir, "board.sqlite")
  const file = join(dir, "composer.js")
  const original = 'export function enhance(input, status) { status.textContent = "Send" }'
  writeFileSync(file, original)
  let board = openBoard(path)
  t.after(() => {
    board.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const project = openProject(dir)
  const advance = crew(board, project, dir)
  for (const brief of ["Add a live word count", "Show characters remaining"]) {
    const plan = await board.lead.plan({ brief })
    assert.ok(plan.ok)
    assert.equal((await board.owner.approve(plan.id)).ok, false)
    for (const state of ["inspect", "build", "check"]) {
      const job = (await board.list()).find((j) => j.id === plan.id)
      assert.ok(job && job.state === state)
      await advance(job)
    }
  }
  assert.equal(readFileSync(file, "utf8"), original)
  board.close()
  board = openBoard(path)
  const resume = crew(board, project, dir)
  const jobs = await board.list()
  assert.equal(jobs.length, 2)
  for (const job of jobs) {
    assert.equal(job.state, "review")
    assert.ok((await board.owner.approve(job.id)).ok)
    const approved = (await board.list()).find((j) => j.id === job.id)
    assert.ok(approved)
    await resume(approved)
  }
  const results = await board.list()
  assert.deepEqual(results.map((j) => j.state).sort(), ["done", "outdated"])
  const applied = results.find((j) => j.state === "done")
  assert.ok(applied)
  assert.equal(project.read(), JSON.parse(applied.patch).after)
  assert.ok(project.apply(JSON.parse(applied.patch)))
})
