import { noAnswer, start, worked, type Client } from "typebound"
import { connect, remote, type Sent } from "typebound/client"
import { memory } from "typebound/memory"
import { factory } from "./factory/factory.ts"
import { cost } from "./factory/run/work/cost.ts"
import { spend } from "./factory/task/work/spend.ts"

// Exported without types of their own, the way a library built on this one would.
export { factory }
export const launch = { send: async () => worked({ sandbox: "box" }), look: async () => noAnswer() }
export const live = start(factory, { store: memory(), work: { task: { spend }, run: { cost, launch } } })
export const sdk = connect<typeof factory>({ url: "https://factory.example.com" })
export type Factory = Client<typeof factory>

const send = remote({ url: "https://factory.example.com" })
export const ask = (sent: Sent) => send(sent)
export const askAsync = async (sent: Sent) => await send(sent)
export async function failure(sent: Sent) {
  const answer = await send(sent)
  return answer.ok ? undefined : answer.error
}

const ada = live.as({ id: "ada", roles: ["manager"] })
const pi = live.as({ id: "pi", roles: ["worker"] })
const bo = live.as({ id: "bo", roles: ["reviewer"] })

export async function day() {
  const task = await ada.task.plan({ title: "Add search", budget: 500 })
  if (!task.ok) return task.error.tag
  const run = await ada.run.open({ task: task.id, worker: "pi", cost: 200 })
  const over = await ada.run.open({ task: task.id, worker: "pi", cost: 900 })
  if (!run.ok || over.ok) return "the wrong one was refused"
  await live.tick()
  await pi.run.submit(run.id, { files: ["search.ts"] })
  const approved = await bo.run.approve(run.id)
  return `${approved.ok ? approved.state : approved.error.tag}, and ${over.error.tag} the next time`
}

console.log(await day())
