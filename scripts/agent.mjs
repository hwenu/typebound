import { strict as assert } from "node:assert"
import { pathToFileURL } from "node:url"

// Load the extracted README from the isolated consumer so these checks use its installed tarball.
export async function checkAgent(file) {
  const { openDesk } = await import(pathToFileURL(file).href)
  for (let shift = 0; shift < 100; shift++) {
    const { desk, toolsFor } = openDesk()
    const tools = Array.from({ length: 6 }, (_, i) => toolsFor("order-" + i))
    assert.deepEqual(Object.keys(tools[0]), ["requestBook"])
    const call = (i) => tools[i].requestBook({ id: "book-" + i })
    const answers = await Promise.all(tools.map((_, i) => call(i)))
    const saved = desk.snapshot()
    assert.equal(saved.history.length, 6)
    assert.equal(saved.data.reserved.length, 5)
    assert.equal(saved.data.pending.length, 1)
    for (const [i, answer] of answers.entries()) {
      const review = saved.data.pending.includes("book-" + i)
      assert.equal(saved.data.reserved.includes("book-" + i), !review)
      assert.deepEqual(answer, { kind: "done", review })
      assert.deepEqual(await call(i), { kind: "already", review })
    }
    const retries = await Promise.all(Array.from({ length: 20 }, () => call(0)))
    assert(retries.every((answer) => answer.kind === "already"))
    assert.deepEqual(await tools[0].requestBook({ id: "changed" }), { kind: "otherTerms" })
    for (const input of [{ id: "a", scope: "west" }, { id: "a", person: "staff" }, { id: 1 }, null])
      await assert.rejects(toolsFor("invalid").requestBook(input), { name: "TypeboundError", code: "schema" })
    assert.deepEqual(desk.snapshot(), saved)
    await desk.transaction((tx) => { tx.data.active = false })
    const inactive = desk.snapshot()
    assert.deepEqual(await call(0), { kind: "signedOut" })
    assert.deepEqual(await toolsFor("new").requestBook({ id: "b" }), { kind: "signedOut" })
    assert.deepEqual(desk.snapshot(), inactive)
  }
  console.log("Verified 100 shifts using the README agent tool.")
}
