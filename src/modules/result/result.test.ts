import assert from "node:assert/strict"
import { test } from "node:test"
import { ok, okSync } from "#modules/result/service.js"

test("a throw or rejection keeps the original cause, even when it is undefined", async () => {
  const cause = new TypeError("unavailable")
  const fail = () => {
    throw cause
  }
  for (const result of [okSync(fail), await ok(fail), await ok(() => Promise.reject(cause))]) {
    assert.ok(!result.ok)
    assert.equal(result.error, cause)
  }
  assert.deepEqual(await ok(() => Promise.reject(undefined)), { ok: false, error: undefined })
  assert.deepEqual(
    okSync(() => undefined),
    { ok: true, value: undefined },
  )
})
