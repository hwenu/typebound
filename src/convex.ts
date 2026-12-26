import type {
  ArgsAndOptions,
  TransactionLimits,
  FunctionReference,
  FunctionVisibility,
  GenericDataModel,
  GenericMutationCtx,
  GenericQueryCtx,
} from "convex/server"
import { v, type ObjectType, type PropertyValidators, type VObject } from "convex/values"
import { typebound } from "./index.js"
import type { Action } from "./action.js"
import type { All, Application, Module, Public, Request } from "./compose.js"
import type { Operation } from "./host.js"
import { record, rememberShape, TypeboundError, type Data, type Schema, type ShapeDescription } from "./schema.js"
import type { View } from "./view.js"

export type ViewCtx = Pick<GenericQueryCtx<GenericDataModel>, "auth" | "runQuery">
export type ActionCtx = Pick<
  GenericMutationCtx<GenericDataModel>,
  "auth" | "runQuery" | "runMutation" | "scheduler"
>
export const operations: ReturnType<typeof typebound<ViewCtx, ActionCtx>> = typebound<ViewCtx, ActionCtx>()

type Input<F extends PropertyValidators> = Schema<ObjectType<F>> & { validator: VObject<ObjectType<F>, F> }

/** Keep Convex's validator in the endpoint. Validate direct calls as well. */
export function args<F extends PropertyValidators>(fields: F, custom?: Schema<ObjectType<F>>): Input<F> {
  fields = { ...fields }
  const validator = v.object(fields)
  const entries = Object.entries(fields)
  if (
    !custom &&
    entries.some(
      ([, v]) => !["string", "boolean", "float64", "int64", "null", "bytes", "literal"].includes(v.kind),
    )
  ) {
    throw new TypeboundError("schema", "Supply a parser for complex Convex fields")
  }
  function matches(raw: unknown): raw is ObjectType<F> {
    if (!record(raw) || Object.keys(raw).some((k) => !Object.hasOwn(fields, k))) return false
    return entries.every(([key, field]) => {
      if (!Object.hasOwn(raw, key)) return field.isOptional === "optional"
      const value = raw[key]
      switch (field.kind) {
        case "string":
          return typeof value === "string"
        case "boolean":
          return typeof value === "boolean"
        case "float64":
          return typeof value === "number"
        case "int64":
          return typeof value === "bigint" && BigInt.asIntN(64, value) === value
        case "null":
          return value === null
        case "bytes":
          return value instanceof ArrayBuffer
        case "literal":
          return value === field.value
        default:
          return false
      }
    })
  }
  const input: Input<F> = {
    validator,
    keys: Object.freeze(Object.keys(fields)),
    parse(raw: unknown) {
      if (custom) return custom.parse(raw)
      if (!matches(raw)) throw new TypeboundError("schema", "Invalid Convex input")
      return raw
    },
  }
  if (custom) return input
  const shape: Exclude<ShapeDescription, "opaque">[number][] = []
  for (const [name, field] of entries) {
    const type = field.kind === "float64" ? "number" : field.kind
    if (
      type !== "string" &&
      type !== "boolean" &&
      type !== "int64" &&
      type !== "number" &&
      type !== "bytes" &&
      type !== "null"
    )
      return input
    shape.push({ name, type, optional: field.isOptional === "optional" })
  }
  return rememberShape(input, shape)
}

export function mutationStep<const N extends string, M extends FunctionReference<"mutation", FunctionVisibility>>(
  name: N,
  ref: M,
) {
  type Params = ArgsAndOptions<M, { transactionLimits?: TransactionLimits }>
  const step = operations.write(name, (tx, params: Params) => tx.runMutation(ref, ...params))
  function prepare(...params: Params) {
    return step(params)
  }
  Object.defineProperty(prepare, "name", { value: name, writable: true })
  return Object.freeze(Object.assign(prepare, { name, kind: step.kind, key: step.key }))
}

type Modules = readonly Module<ViewCtx, ActionCtx>[]
type Bound<F extends PropertyValidators, O extends Data> = Pick<
  Action<ViewCtx, ActionCtx, ObjectType<F>, O>,
  "invoke"
> & { input: Input<F> }

type Context<Extra extends PropertyValidators> = {
  args: Extra
  scope: (value: ObjectType<Extra>) => string | undefined
}
type App<M extends Modules, H extends boolean> = Application<ViewCtx, ActionCtx, M, H>

function requestFields<H extends boolean>(
  tracks: H,
): H extends true ? { request: ReturnType<typeof v.string> } : Record<never, never>
function requestFields(tracks: boolean) {
  return tracks ? { request: v.string() } : {}
}

export function bind<const M extends Modules, H extends boolean>(
  app: App<M, H>,
): ReturnType<typeof wire<M, H, Record<never, never>>>
export function bind<const M extends Modules, H extends boolean, Extra extends PropertyValidators>(
  app: App<M, H>,
  context: Context<Extra>,
): ReturnType<typeof wire<M, H, Extra>>
export function bind<M extends Modules, H extends boolean, Extra extends PropertyValidators>(
  app: App<M, H>,
  context?: Context<Extra>,
) {
  return context ? wire(app, context) : wire(app, { args: {}, scope: () => undefined })
}

function wire<M extends Modules, H extends boolean, Extra extends PropertyValidators>(
  app: App<M, H>,
  context: Context<Extra>,
) {
  type Registered = { name: All<M>["name"] }
  if ("input" in context.args || "request" in context.args) {
    throw new TypeboundError("composition", "Context shadows an operation argument")
  }
  const extra = context.args
  const request = requestFields(app.tracksRequests)
  function call<V extends ObjectType<Extra>>(value: V) {
    return { ...value, scope: context.scope(value) }
  }
  function action<A extends Operation & Registered & Public, F extends PropertyValidators, O extends Data>(
    op: A & Bound<F, O>,
  ) {
    if (Object.is(op.needs, "system"))
      throw new TypeboundError("composition", "Use an internal mutation for " + op.name)
    return {
      args: { ...extra, ...request, input: op.input.validator },
      handler: (tx: ActionCtx, value: ObjectType<Extra> & { input: ObjectType<F> } & Request<H>) =>
        app.run<A, ObjectType<F>, O>(op, tx, call(value)),
    }
  }
  function system<A extends Operation & Registered, F extends PropertyValidators, O extends Data>(
    op: A & Bound<F, O> & { needs: "system" },
  ) {
    if (op.needs !== "system") throw new TypeboundError("composition", "Expected a system declaration")
    return {
      args: { ...extra, ...request, input: op.input.validator },
      handler: (tx: ActionCtx, value: ObjectType<Extra> & { input: ObjectType<F> } & Request<H>) =>
        app.system<A, ObjectType<F>, O>(op, tx, call(value)),
    }
  }
  function view<F extends PropertyValidators, T>(
    op: View<ViewCtx, ActionCtx, ObjectType<F>, T> & Registered & { input: Input<F> },
  ) {
    return {
      args: { ...extra, input: op.input.validator },
      handler: (db: ViewCtx, value: ObjectType<Extra> & { input: ObjectType<F> }) => app.look(op, db, call(value)),
    }
  }
  return { action, system, view, describe: app.describe }
}

export type ActionReasons<D> = D extends { handler: (...args: never[]) => Promise<infer T> }
  ? Extract<T, { kind: "refused"; because: string }>["because"]
  : never
