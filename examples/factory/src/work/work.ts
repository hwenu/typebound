import { refused, worked, type Live, type WorkFor } from "typebound"
import type { factory } from "../app.ts"
import type { Conversations } from "./conversations.ts"
import type { Repository } from "./repository.ts"
import { codeTools, planTools } from "./tools.ts"

type Parts = {
  readonly live: () => Live<typeof factory>
  readonly conversations: Conversations
  readonly repository: Repository
  /** The command that decides whether a commit is good. */
  readonly checks: string
  readonly tell: (text: string) => Promise<void> | void
}

const runTheBoard = `You run a board. You never write code yourself.
Create the agents you need, plan each change, and assign it to a builder. When its checks pass, ask a different agent to review it.
When something is stuck, read why. Then write a better plan, choose somebody else, or try again.
Look at the board with change_mine before you decide. Stop when there is nothing left for you to do.`
const buildIt = `Build the change you are given. Run the checks yourself and fix what they find.
When they pass, commit it and hand the commit in with change_handBack.
If the plan is wrong or you can't go on, say so with change_block.`
const reviewIt = `Read the change you are given. Say whether it does what the plan asks, with change_endorse or change_sendBack.`

/** The code the plan said it still needed. Leave one out and this doesn't compile. */
export function workFor({ live, conversations, repository, checks, tell }: Parts): WorkFor<typeof factory> {
  const host = () => live().as({ id: "host", roles: ["host"] })

  /** An agent this board's manager created, or the reason it can't be used. */
  async function find(id: string | null, board: string) {
    const agent = await host().agent.show(id ?? "")
    if (!agent.ok) return { ok: false, why: `There is no agent ${id}. Assign the id of one you created.` } as const
    if (agent.board !== board) return { ok: false, why: `${agent.name} works on another board.` } as const
    if (agent.state === "retired") return { ok: false, why: `${agent.name} is retired.` } as const
    return { ok: true, agent } as const
  }

  return {
    board: { count: ({ board }) => ({ started: board.started + 1 }) },

    message: {
      wakeManager: {
        async send({ sends, key }) {
          const board = await host().board.show(sends.board)
          if (!board.ok) return refused("The board is gone.")
          const me = { id: board.manager, roles: ["manager"] }
          return conversations.take({
            conversation: `manager-${board.id}`,
            instructions: runTheBoard,
            tools: planTools(live(), me),
            content: lines({ "": sends.note, board: board.id, goal: board.goal, change: sends.change }),
            key,
          })
        },
      },
    },

    change: {
      wakeBuilder: {
        async send({ sends, key }) {
          const found = await find(sends.builder, sends.board)
          if (!found.ok) return refused(found.why)
          const { id, instructions, tools } = found.agent
          const path = await repository.toBuild(sends.id, key)
          return conversations.take({
            conversation: `builder-${sends.id}-${id}`,
            instructions: `${buildIt}\n\n${instructions}`,
            tools: [
              ...planTools(live(), { id, roles: ["builder"] }),
              ...codeTools(repository, path, checks, tools),
            ],
            content: lines({
              "": sends.title,
              change: sends.id,
              plan: sends.plan,
              "from your manager": sends.note,
              "what went wrong last": sends.why,
            }),
            key,
          })
        },
      },
      wakeReviewer: {
        async send({ sends, key }) {
          const found = await find(sends.reviewer, sends.board)
          if (!found.ok) return refused(found.why)
          const { id, instructions } = found.agent
          const path = await repository.toReview(sends.id, sends.commit ?? "")
          return conversations.take({
            conversation: `reviewer-${sends.id}-${id}`,
            instructions: `${reviewIt}\n\n${instructions}`,
            tools: [
              ...planTools(live(), { id, roles: ["reviewer"] }),
              ...codeTools(repository, path, checks, ["read", "check"]),
            ],
            content: lines({ "": sends.title, change: sends.id, plan: sends.plan, commit: sends.commit }),
            key,
          })
        },
      },
      checks: { send: ({ sends, key, signal }) => repository.check(sends.commit ?? "", checks, key, signal) },
      merge: {
        send: ({ sends }) => repository.land(sends.commit ?? ""),
        async look({ sends }) {
          const change = await host().change.show(sends.id)
          return repository.landed(change.ok ? (change.commit ?? "") : "")
        },
      },
    },

    alert: {
      tellOwner: {
        async send({ sends }) {
          const board = await host().board.show(sends.board)
          if (!board.ok) return refused("The board is gone.")
          if (!board.tellMe.includes(sends.about)) return refused("You didn't ask to hear about this.")
          const change = sends.change ? await host().change.show(sends.change) : null
          await tell(news(sends.about, board.name, change?.ok ? change : null))
          return worked()
        },
      },
    },
  }
}

type Told = { readonly id: string; readonly title: string }

function news(about: "stuck" | "approval" | "merged", board: string, change: Told | null) {
  if (!change) return `${board}: the manager isn't answering.`
  if (about === "approval")
    return `${board}: "${change.title}" is ready. Let it onto main with: change approve ${change.id}`
  if (about === "merged") return `${board}: "${change.title}" is on main.`
  return `${board}: "${change.title}" is stuck. Its manager knows. See why with: change show ${change.id}`
}

function lines(parts: Record<string, string | null>) {
  return Object.entries(parts)
    .filter(([, value]) => value)
    .map(([name, value]) => (name ? `${name}: ${value}` : value))
    .join("\n")
}
