import {
  internalActionGeneric,
  internalMutationGeneric,
  makeFunctionReference,
  mutationGeneric,
  queryGeneric,
  type GenericActionCtx,
  type GenericDataModel,
  type GenericQueryCtx,
  type RegisteredAction,
  type RegisteredMutation,
  type RegisteredQuery,
} from "convex/server"
import { ConvexError, v } from "convex/values"
import type { App } from "../language/app.js"
import type { Actor } from "../language/role.js"
import type { NotSignedIn } from "../reach/client.js"
import type { Answer } from "../run/answers.js"
import { ask, type Ask } from "../run/attempt.js"
import type { Engine } from "../run/engine.js"
import { finish, makeCall, take, timeUp, type Job, type Made } from "../run/later.js"
import type { HandWritten } from "../run/perform.js"
import { engineFor, type Config, type Live } from "../run/start.js"
import type { Row, Store } from "../stores/store.js"
import { storeOn, type Writes } from "./store.js"

type Asker = Pick<GenericQueryCtx<GenericDataModel>, "auth" | "db">
type Shared = {
  /** The name of the file this is in, such as "factory" for convex/factory.ts. */
  readonly at: string
  /** Work out who is asking. Give back null for a stranger. */
  readonly who: (ctx: Asker) => Actor | null | Promise<Actor | null>
}
export type Settings<A> = Shared & Omit<Config<A>, "store" | "clock" | "ids">

type Args = {
  readonly name: string
  readonly id?: string | null
  readonly input?: unknown
  readonly request?: string | null
  readonly could?: boolean
}
type Ctx = Pick<GenericActionCtx<GenericDataModel>, "runMutation">
export type Served<A> = {
  /** Export all of these from your file. Only `ask` and `look` can be called from outside. */
  readonly functions: {
    readonly ask: RegisteredMutation<"public", Args, Promise<Answer>>
    readonly look: RegisteredQuery<"public", Args, Promise<Answer>>
    readonly askAs: RegisteredMutation<
      "internal",
      Args & { readonly actor: Actor; readonly traceparent?: string | null },
      Promise<Answer>
    >
    readonly due: RegisteredMutation<"internal", {}, Promise<void>>
    readonly expire: RegisteredMutation<"internal", { readonly row: Row }, Promise<void>>
    readonly call: RegisteredAction<"internal", { readonly job: Job }, Promise<void>>
    readonly ended: RegisteredMutation<"internal", { readonly job: Job; readonly made: Made }, Promise<void>>
  }
  /** The running app, for `http()` and `mcp()` inside an HTTP action. */
  readonly live: (ctx: Ctx) => Pick<Live<A>, "app" | "ask" | "engine">
}

const orNull = v.optional(v.union(v.string(), v.null()))
const asked = {
  name: v.string(),
  id: orNull,
  input: v.optional(v.any()),
  request: orNull,
  could: v.optional(v.boolean()),
}
const actor = v.object({ id: v.string(), roles: v.array(v.string()), scope: v.optional(v.string()) })
const mostAtOnce = 50

/** Run a plan on Convex. Its tables come from `tables()`, and its functions from here. */
export function serve<const A extends App>(app: A, settings: Settings<A>): Served<A>
export function serve(
  app: App,
  settings: Shared & Omit<Config<App>, "store" | "work"> & { readonly work?: HandWritten },
): object {
  const { at, who, ...rest } = settings
  const base = engineFor(app, { ...rest, store: nowhere })
  const askAs = makeFunctionReference<"mutation">(`${at}:askAs`)
  const due = makeFunctionReference<"mutation">(`${at}:due`)
  const expire = makeFunctionReference<"mutation">(`${at}:expire`)
  const call = makeFunctionReference<"action">(`${at}:call`)
  const ended = makeFunctionReference<"mutation">(`${at}:ended`)

  /** Do some work in one Convex mutation. If saving stopped half way, throw, so that Convex undoes it. */
  async function change<T>(
    ctx: { db: Writes["db"]; scheduler: Scheduler },
    work: (engine: Engine) => Promise<T>,
  ): Promise<T> {
    const store = storeOn(base.plan, ctx.db, { db: ctx.db, wake: (at) => ctx.scheduler.runAt(at, due, {}) })
    const result = await work({ ...base, store, attempts: new Map() })
    if (store.halfSaved()) throw new ConvexError({ ok: false, error: { tag: "Broken", trace: traceOf(result) } })
    return result
  }

  async function personAsking(ctx: Asker) {
    try {
      return await who(ctx)
    } catch (error) {
      base.onBroken(error, "working out who is asking")
      return null
    }
  }

  const functions = {
    ask: mutationGeneric({
      args: asked,
      async handler(ctx, args): Promise<Answer> {
        const actor = await personAsking(ctx)
        return actor ? change(ctx, (engine) => ask(engine, { ...args, actor })) : stranger
      },
    }),
    // A query can't save, so anything that isn't a read is only asked whether it could be done.
    look: queryGeneric({
      args: asked,
      async handler(ctx, args): Promise<Answer> {
        const actor = await personAsking(ctx)
        const engine = { ...base, store: storeOn(base.plan, ctx.db), attempts: new Map() }
        return actor ? ask(engine, { ...args, actor, could: !base.plan.reads.has(args.name) }) : stranger
      },
    }),
    askAs: internalMutationGeneric({
      args: { ...asked, actor, traceparent: orNull },
      handler: (ctx, args): Promise<Answer> => change(ctx, (engine) => ask(engine, args)),
    }),
    due: internalMutationGeneric({
      args: {},
      handler: (ctx): Promise<void> =>
        change(ctx, async (engine) => {
          for (let count = 0; count < mostAtOnce; count += 1) {
            const { found, job, deadline } = await take(engine)
            if (!found) return
            if (job) await ctx.scheduler.runAfter(0, call, { job })
            // On its own, so that if it breaks, putting it back for later is still saved.
            if (deadline) await ctx.scheduler.runAfter(0, expire, { row: deadline })
          }
          await ctx.scheduler.runAfter(0, due, {})
        }),
    }),
    expire: internalMutationGeneric({
      args: { row: v.any() },
      handler: (ctx, { row }): Promise<void> => change(ctx, (engine) => timeUp(engine, row)),
    }),
    call: internalActionGeneric({
      args: { job: v.any() },
      async handler(ctx, { job }): Promise<void> {
        const { bug, ...made } = await makeCall(base, job)
        if (bug !== undefined) base.onBroken(bug, job.name)
        await ctx.runMutation(ended, { job, made })
      },
    }),
    ended: internalMutationGeneric({
      args: { job: v.any(), made: v.any() },
      handler: (ctx, { job, made }): Promise<void> => change(ctx, (engine) => finish(engine, job, made)),
    }),
  }

  const live = (ctx: Ctx) => ({
    app,
    engine: base,
    ask: (one: Ask) => ctx.runMutation(askAs, { ...one }).catch(undone),
  })
  return { functions, live }
}

type Scheduler = GenericActionCtx<GenericDataModel>["scheduler"]
const stranger: { ok: false; error: NotSignedIn } = { ok: false, error: { tag: "NotSignedIn" } }

/** Checks happen before there is a request, when there is no database yet. */
const nowhere: Store = {
  transaction: () => Promise.reject(new TypeError("There is no database outside a Convex function")),
}

function traceOf(result: unknown): string {
  return String(Object(Object(result).error).trace ?? "")
}

/** Convex undid everything because saving broke. The caller gets the same answer as for any other bug. */
function undone(error: unknown): Answer {
  if (error instanceof ConvexError && Object(error.data).ok === false) return error.data
  throw error
}
