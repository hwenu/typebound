import assert from "node:assert/strict"
import { test } from "node:test"
import { split } from "./split.js"

test("an even bill is split evenly", () => {
  assert.deepEqual(split(900, 3), [300, 300, 300])
})

test("nobody pays more than a cent more than anybody else", () => {
  for (const [cents, people] of [
    [1000, 3],
    [1000, 7],
    [9999, 12],
  ]) {
    const shares = split(cents, people)
    assert.ok(Math.max(...shares) - Math.min(...shares) <= 1, `${cents} between ${people}: ${shares}`)
  }
})
