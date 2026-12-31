import type { App } from "#modules/language/service.js"
import type { Actor } from "#modules/language/role.js"
import { workProblems } from "#modules/plan/gaps.js"
import { layout } from "#modules/plan/layout.js"
import { problems } from "#modules/plan/problems.js"
import type { Sink } from "#modules/signals/types.js"
import { historyTable } from "#modules/stores/service.js"
import type { Row, Store } from "#modules/stores/types.js"
import type { Answer } from "./types.js"
import { ask, type Ask } from "./attempt.js"
import { callsFor, type Client } from "./client.js"
import type { Engine } from "./engine.js"
import { doDue } from "./later.js"
import type { HandWritten } from "./perform.js"
import type { WorkFor } from "./work.js"

/** Proof that something happened. Saved with the change itself, so it can't be lost or made up. */
export type Entry = {
  readonly id: string
  readonly at: number
  readonly by: string
  readonly operation: string
  readonly thing: string
  readonly subject: string
  readonly from: string
  readonly to: string
  readonly event: string
  /** What set it off, when it wasn't a person. */
  readonly because: string | null
  readonly changed: Readonly<Record<string, unknown>>
  readonly trace: string
}

type Settings = {
  readonly store: Store
  readonly telemetry?: readonly Sink[]
  readonly clock?: () => number
  readonly ids?: () => string
  /** Hears about every bug, with the real error. Prints it unless you say otherwise. */
  readonly onBroken?: (error: unknown, about: string) => void
}
export type Config<A> = Settings &
  ([keyof WorkFor<A>] extends [never] ? { readonly work?: {} } : { readonly work: WorkFor<A> })

export type Live<A = App> = {
  readonly app: A
  /** Everything this person can ask for. */
  readonly as: (actor: Actor) => Client<A>
  /** The same thing by name, for entrances that only have words: HTTP, a command line, an agent. */
  readonly ask: (asked: Ask) => Promise<Answer>
  /** Do every outside call and deadline that is due. Gives back how many there were. */
  readonly tick: () => Promise<number>
  /** Keep doing what is due until you call the function it gives back. */
  readonly keepGoing: (every?: number) => () => Promise<void>
  /** Who did what to one thing, oldest first. */
  readonly history: (about: { thing: string; id: string; scope?: string }) => Promise<readonly Entry[]>
  readonly engine: Engine
}

export class PlanProblem extends Error {
  override readonly name = "PlanProblem"
  readonly problems: readonly string[]
  constructor(app: string, problems: readonly string[]) {
    super(`The plan for ${app} isn't ready:\n${problems.map((one) => `  - ${one}`).join("\n")}`)
    this.problems = problems
  }
}

/** Bring a plan to life: the plan, a database, and the code the plan said it still needed. */
export function start<const A extends App>(app: A, config: Config<A>): Live<A>
export function start(app: App, config: Loose): object {
  const engine = engineFor(app, config)
  const { store, plan, onBroken } = engine

  function keepGoing(every = 1_000) {
    let going = true
    let wake = () => {}
    const loop = async () => {
      while (going) {
        await doDue(engine).catch((error: unknown) => onBroken(error, "the work that was due"))
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, every)
          wake = () => (clearTimeout(timer), resolve())
        })
      }
    }
    const stopped = loop()
    return () => {
      going = false
      wake()
      return stopped
    }
  }

  async function history({ thing, id, scope = "" }: { thing: string; id: string; scope?: string }) {
    const match = { thing, subject: id, scope }
    const rows = await store.transaction((tx) =>
      tx.find(historyTable, { match, order: ["version", "oldest"], limit: 10_000 }),
    )
    return rows.map(entry)
  }

  return {
    app,
    as: (actor: Actor) => callsFor(plan, (asked) => ask(engine, { ...asked, actor })),
    ask: (asked: Ask) => ask(engine, asked),
    tick: () => doDue(engine),
    keepGoing,
    history,
    engine,
  }
}

type Loose = Settings & { readonly work?: HandWritten }

/** Check the plan and everything it needs, before anything can run. */
export function engineFor(app: App, config: Loose): Engine {
  const { store, telemetry = [], clock = Date.now, ids = () => crypto.randomUUID(), work = {} } = config
  const onBroken = config.onBroken ?? ((error, about) => console.error(`${about} broke:`, error))
  const found = [...problems(app), ...workProblems(app, work)]
  if (found.length) throw new PlanProblem(app.name, found)
  return { plan: layout(app), store, work, sinks: telemetry, clock, ids, onBroken, attempts: new Map() }
}

function entry(row: Row): Entry {
  const words = (field: string) => String(row[field])
  const { because, changed } = row
  return {
    id: row.id,
    at: Number(row["at"]),
    by: words("by"),
    operation: words("operation"),
    thing: words("thing"),
    subject: words("subject"),
    from: words("from"),
    to: words("to"),
    event: words("event"),
    because: typeof because === "string" ? because : null,
    changed: { ...Object(changed) },
    trace: words("trace"),
  }
}
