import type { Diagnostics } from "../../observation.js"
import type { ApiFromModules, FunctionReference, GenericActionCtx, GenericDataModel } from "convex/server"
import type { Carriers, DeliveryResult } from "../../durable/index.js"
import type { Answer } from "../../host.js"
import type * as errands from "./component/errands.js"
import type * as history from "./component/history.js"
import type { reportReasons } from "./report.js"

// Infer the mounted API from the component rather than maintaining a second schema.
export type Api = ApiFromModules<{ errands: typeof errands; history: typeof history }>
type Mounted<T, Name> =
  T extends FunctionReference<infer K, "public", infer A, infer R>
    ? FunctionReference<K, "internal", A, R, Name>
    : never
export type DurableComponent<Name extends string | undefined = string | undefined> = {
  [F in keyof Api]: { [K in keyof Api[F]]: Mounted<Api[F][K], Name> }
}
export type CarryCtx = Pick<GenericActionCtx<GenericDataModel>, "runQuery" | "runMutation" | "scheduler">
export type Carrying = Diagnostics<CarryCtx> & {
  component: DurableComponent
  carriers: Carriers<CarryCtx>
  clock: { now: (ctx: Pick<CarryCtx, "runQuery">) => number | Promise<number> }
  report: FunctionReference<
    "mutation",
    "internal",
    { request: string; input: { errand: string; sent: boolean; attempt: number } },
    Answer<DeliveryResult, (typeof reportReasons)[number]>
  >
  again: FunctionReference<"action", "internal", { id: string }>
}
