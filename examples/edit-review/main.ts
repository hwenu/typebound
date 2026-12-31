import assert from "node:assert/strict"
import { start } from "typebound"
import { memory } from "typebound/memory"
import { review } from "./review.ts"

const store = memory()
const live = start(review, {
  store,
  work: {
    edit: {
      propose: ({ edit }) => ({ preview: edit.source }),
      approve: ({ edit }) => {
        const { source, before, after } = edit
        assert.ok(before && after)
        return { source: source.replace(before, () => after) }
      },
    },
  },
})
const workspace = live.as({ id: "lab", roles: ["workspace"] })
const agent = live.as({ id: "pi", roles: ["agent"] })
const owner = live.as({ id: "ada", roles: ["owner"] })

for (const decision of ["approve", "decline", "stale"]) {
  const opened = await workspace.edit.open({ file: "Chat.tsx", source: "<button>Send</button>" })
  assert.ok(opened.ok)
  const { id } = opened
  const missing = await agent.edit.propose(id, { before: "Save", after: "Send" })
  assert.ok(!missing.ok && missing.error.tag === "AmbiguousEdit")
  const proposal = await agent.edit.propose(id, { before: "Send", after: "Send message" })
  assert.ok(proposal.ok)
  const forbidden = await agent.edit.approve(id)
  assert.ok(!forbidden.ok && forbidden.error.tag === "NotAllowed")

  if (decision === "stale") {
    const changed = await workspace.edit.refresh(id, { source: "<button>Post</button>" })
    assert.ok(changed.ok)
  }
  const result = decision === "decline" ? await owner.edit.decline(id) : await owner.edit.approve(id)
  if (decision === "approve")
    assert.ok(result.ok && "source" in result && result.source === "<button>Send message</button>")
  if (decision === "decline") assert.ok(result.ok && result.state === "declined")
  if (decision === "stale") assert.ok(!result.ok && result.error.tag === "StalePreview")
  const saved = store.rows("edit").find((row) => row.id === id)
  const label = decision === "approve" ? "Send message" : decision === "stale" ? "Post" : "Send"
  assert.equal(saved?.source, `<button>${label}</button>`)
  console.log(decision, result.ok ? result.state : result.error.tag)
}
