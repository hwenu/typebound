import { start, type Actor } from "typebound"
import { memory } from "typebound/memory"
import { collect, metrics } from "typebound/signals"
import { factory } from "../../examples/factory/factory.ts"
import { cost } from "../../examples/factory/run/work/cost.ts"
import { launch } from "../../examples/factory/run/work/launch.ts"
import { submit } from "../../examples/factory/run/work/submit.ts"
import { spend } from "../../examples/factory/task/work/spend.ts"

type Store = Parameters<typeof start<typeof factory>>[1]["store"]
type Work = Parameters<typeof start<typeof factory>>[1]["work"]

export const people = {
  ada: { id: "ada", roles: ["manager"] },
  pi: { id: "pi", roles: ["worker"] },
  mo: { id: "mo", roles: ["worker"] },
  bo: { id: "bo", roles: ["reviewer"] },
  cy: { id: "cy", roles: ["worker", "reviewer"] },
} satisfies Record<string, Actor>

/** A pretend service that starts sandboxes. Tests decide how it behaves. */
export function sandboxes() {
  const running = new Map<string, string>()
  const calls: string[] = []
  const service = {
    running,
    calls,
    /** What happens to the next answers: "ok", "full", "drop" (started, but we never hear) or "dead" (never started). */
    next: [] as ("ok" | "full" | "drop" | "dead")[],
    async start(key: string) {
      calls.push(`start ${key}`)
      const how = service.next.shift() ?? "ok"
      if (how === "full") return { full: true } as const
      if (how === "dead") throw new Error("connection refused")
      running.set(key, `box-${running.size + 1}`)
      if (how === "drop") throw new Error("connection reset")
      return { id: running.get(key) ?? "" }
    },
    async find(key: string) {
      calls.push(`find ${key}`)
      const id = running.get(key)
      return id ? { id } : null
    },
  }
  return service
}

/** The whole factory, running on a pretend database with a clock you can move. */
export function world(options: { store?: Store; work?: Partial<Work["run"]> } = {}) {
  const boxes = sandboxes()
  const time = { now: Date.UTC(2027, 0, 4, 9) }
  const signals = collect()
  const numbers = metrics()
  const broken: string[] = []
  const db = memory()
  const live = start(factory, {
    store: options.store ?? db,
    work: { task: { spend }, run: { submit, cost, launch: launch(boxes), ...options.work } },
    telemetry: [signals, numbers],
    clock: () => time.now,
    onBroken: (error, about) => broken.push(`${about}: ${error instanceof Error ? error.message : String(error)}`),
  })
  const as = {
    ada: live.as(people.ada),
    pi: live.as(people.pi),
    mo: live.as(people.mo),
    bo: live.as(people.bo),
    cy: live.as(people.cy),
  }
  return { ...as, live, db, boxes, signals, numbers, broken, wait: (ms: number) => (time.now += ms), time }
}

/** The answer, when a test needs it to have worked. */
export function good<T extends { readonly ok: boolean }>(answer: T): Extract<T, { readonly ok: true }> {
  if (worked(answer)) return answer
  throw new Error(`Expected it to work, but got ${JSON.stringify(answer)}`)
}

function worked<T extends { readonly ok: boolean }>(answer: T): answer is Extract<T, { readonly ok: true }> {
  return answer.ok
}

/** The error, without the parts that say where it came from. */
export function refusal(answer: { readonly ok: boolean; readonly error?: object }): object {
  if (answer.ok || !answer.error) throw new Error(`Expected a no, but got ${JSON.stringify(answer)}`)
  return answer.error
}

/** A task with one run that a worker is busy with. */
export async function busy(w: ReturnType<typeof world>, budget = 500) {
  const task = good(await w.ada.task.plan({ title: "Add search", budget })).id
  const run = good(await w.ada.run.open({ task, worker: "pi", cost: 200 })).id
  await w.live.tick()
  return { task, run }
}
