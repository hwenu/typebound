import { createModels } from "@earendil-works/pi-ai/models"
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai/providers/faux"
import type { Brain } from "./work/conversations.ts"

// Stands in for a model, so the example runs without a key. It only decides what to say next. The tools it
// uses, the commits it makes and the checks they go through are all real.

type Said = { readonly asked: string; readonly results: readonly string[] }
type Step = readonly [tool: string, input: Parameters<typeof fauxToolCall>[1]]
type Transcript = Parameters<FauxResponseFactory>[0]

const firstTry = `/** What each person pays, in cents. */
export function split(cents, people) {
  const share = Math.floor(cents / people)
  const left = cents - share * people
  return Array.from({ length: people }, (_, person) => (person === 0 ? share + left : share))
}
`
const anotherTry = `/** What each person pays, in cents. */
export function split(cents, people) {
  const share = Math.floor(cents / people)
  const left = cents - share * people
  return Array.from({ length: people }, (_, person) => (person === people - 1 ? share + left : share))
}
`
const betterPlan = `/** What each person pays, in cents. Any cents left over go to the first people, one each. */
export function split(cents, people) {
  const share = Math.floor(cents / people)
  const left = cents - share * people
  return Array.from({ length: people }, (_, person) => (person < left ? share + 1 : share))
}
`
const addsUp = `import assert from "node:assert/strict"
import { test } from "node:test"
import { split } from "./split.js"

test("the shares add up to the bill", () => {
  for (const [cents, people] of [[1000, 3], [1000, 7], [9999, 12]]) {
    const total = split(cents, people).reduce((sum, share) => sum + share, 0)
    assert.equal(total, cents)
  }
})
`

const field = (said: string, name: string) => said.match(new RegExp(`^${name}: (.+)$`, "m"))?.[1] ?? ""
const idIn = (result = "") => result.match(/"id":"([^"]+)"/)?.[1] ?? ""
const idOf = (name: string, team = "") => team.match(new RegExp(`"id":"([^"]+)"[^}]*"name":"${name}"`))?.[1] ?? ""

function manager({ asked, results }: Said): Step | undefined {
  const board = field(asked, "board")
  const id = field(asked, "change")
  if (asked.startsWith("This board is new")) {
    const steps: Step[] = [
      [
        "agent_define",
        {
          board,
          name: "Builder",
          instructions: "Make the smallest change that works, and add a test.",
          tools: ["read", "write", "check"],
        },
      ],
      [
        "agent_define",
        { board, name: "Reviewer", instructions: "Look for amounts that don't add up.", tools: ["read", "check"] },
      ],
      [
        "change_plan",
        {
          board,
          title: "Stop losing cents when a bill is split",
          plan: "Give whatever is left over to the first person.",
        },
      ],
      [
        "change_assign",
        { id: idIn(results[2]), builder: idIn(results[0]), note: "Add a test that the shares add up." },
      ],
    ]
    return steps[results.length]
  }
  if (asked.startsWith("A change is stuck")) {
    const steps: Step[] = [
      ["change_mine", { board }],
      ["agent_team", {}],
      [
        "change_replan",
        {
          id,
          plan: "Give the cents left over to the first people, one each, so nobody pays more than a cent extra.",
        },
      ],
      [
        "change_assign",
        { id, builder: idOf("Builder", results[1]), note: "The first plan was wrong. Follow the new one." },
      ],
    ]
    return steps[results.length]
  }
  if (asked.startsWith("The checks passed")) {
    const steps: Step[] = [
      ["agent_team", {}],
      ["change_askReview", { id, reviewer: idOf("Reviewer", results[0]) }],
    ]
    return steps[results.length]
  }
  return undefined
}

/** Builds, runs the checks, and fixes what they find. When the plan itself is wrong, it says so. */
function builder({ asked, results }: Said): Step | undefined {
  const id = field(asked, "change")
  const write = (text: string): Step => ["write_file", { path: "split.js", text }]
  const wrong =
    "The plan can't work. Whoever gets everything left over pays up to 6 cents more, and a check forbids that."
  const start: Step[] = [
    ["read_file", { path: "split.js" }],
    ["write_file", { path: "total.test.js", text: addsUp }],
  ]
  const steps: Step[] = field(asked, "plan").includes("one each")
    ? [
        ...start,
        write(betterPlan),
        ["run_checks", {}],
        ["commit", { message: "Stop losing cents when a bill is split" }],
        ["change_handBack", { id, commit: results[4] ?? "" }],
      ]
    : [
        ...start,
        write(firstTry),
        ["run_checks", {}],
        write(anotherTry),
        ["run_checks", {}],
        ["change_block", { id, why: wrong }],
      ]
  return steps[results.length]
}

function reviewer({ asked, results }: Said): Step | undefined {
  const note = "The shares add up, and nobody pays more than a cent extra."
  const steps: Step[] = [
    ["diff", {}],
    ["run_checks", {}],
    ["change_endorse", { id: field(asked, "change"), note }],
  ]
  return steps[results.length]
}

const words = (content: string | readonly { type: string; text?: string }[]) =>
  typeof content === "string" ? content : content.map(({ text = "" }) => text).join("")

/** What was asked last, and what each tool has answered since. */
function lastSaid({ messages }: Transcript): Said {
  const from = messages.map(({ role }) => role).lastIndexOf("user")
  const asked = messages[from]
  const results = messages
    .slice(from + 1)
    .flatMap((one) => (one.role === "toolResult" ? [words(one.content)] : []))
  return { asked: asked?.role === "user" ? words(asked.content) : "", results }
}

export function scripted(): Brain {
  const models = createModels()
  const faux = fauxProvider()
  models.setProvider(faux.provider)
  const reply = (context: Transcript) => {
    const said = lastSaid(context)
    const role = field(said.asked, "commit") ? reviewer : field(said.asked, "plan") ? builder : manager
    const step = role(said)
    if (!step) return fauxAssistantMessage("Done.")
    return fauxAssistantMessage(fauxToolCall(step[0], step[1]), { stopReason: "toolUse" })
  }
  faux.setResponses(Array.from({ length: 1_000 }, () => reply))
  const { provider, id } = faux.getModel()
  return { models, provider, modelId: id }
}
