import type {
  GenericActionCtx,
  GenericDataModel,
  GenericQueryCtx,
  RegisteredAction,
  RegisteredMutation,
  RegisteredQuery,
} from "convex/server"
import type { Actor } from "#modules/language/role.js"
import type { Answer } from "#modules/run/types.js"
import type { WorkFor } from "#modules/run/work.js"
import type { Config, Live } from "#modules/run/service.js"
import type { Job, Made } from "#modules/run/later.js"
import type { Row } from "#modules/stores/types.js"

export type Asker = Pick<GenericQueryCtx<GenericDataModel>, "auth" | "db">
export type Shared = {
  /** The name of the file this is in, such as "factory" for convex/factory.ts. */
  readonly at: string
  /** Work out who is asking. Give back null for a stranger. */
  readonly who: (ctx: Asker) => Actor | null | Promise<Actor | null>
}
/** On Convex, an outside call can also be a function of the action's `ctx`, so that it can use Convex itself. */
type OnConvex<W> = {
  readonly [T in keyof W]: {
    readonly [K in keyof W[T]]: W[T][K] extends { readonly send: unknown }
      ? W[T][K] | ((ctx: GenericActionCtx<GenericDataModel>) => W[T][K])
      : W[T][K]
  }
}
type Written<A> = [keyof WorkFor<A>] extends [never]
  ? { readonly work?: {} }
  : { readonly work: OnConvex<WorkFor<A>> }
export type Settings<A> = Shared & Omit<Config<A>, "store" | "clock" | "ids" | "work"> & Written<A>

type Args = {
  readonly name: string
  readonly id?: string | null
  readonly input?: unknown
  readonly request?: string | null
  readonly could?: boolean
}
export type Ctx = Pick<GenericActionCtx<GenericDataModel>, "runMutation">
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
