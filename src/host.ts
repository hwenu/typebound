import type { Awaitable, Effect, Gate, Key } from "./effects.js"
import { TypeboundError, type Data, type Schema } from "./schema.js"

export type Actor = { readonly person: string; readonly scope: string; readonly grants: readonly string[] }
export type Access = Gate | Key<"permission">
export type Given<I> = { input: I; actor: Actor; now: number }
type May = { kind: "yes" } | { kind: "no"; ask: string[]; needs?: string; about?: Data }
type Question = {
  person: string
  scope: string
  needs: string
  input: Data
  on?: string
}
export type Denied = { kind: "denied"; needs: string; ask: string[] }
export type Refused<C extends string> = { kind: "refused"; because: C; about?: Data }
export type Answer<O extends Data, C extends string> =
  | ({ kind: "done" } & O)
  | ({ kind: "already" } & O)
  | Refused<C>
  | Denied
  | { kind: "signedOut" }
  | { kind: "otherTerms" }
export type Entry = { action: string; terms: string; scope: string; at: number } & (
  { kind: "done"; receipt: Data } | Refused<string>
)
type Id = { person: string; request: string }

export type Ports<R, W extends R> = {
  who: (db: R) => Awaitable<string | null>
  now: (db: R) => Awaitable<number>
  may?: (db: R, question: Question) => Awaitable<May>
  grants?: (db: R, actor: Pick<Actor, "person" | "scope">) => Awaitable<readonly string[]>
  history?: {
    terms: (scope: string, name: string, input: Data) => Awaitable<string>
    find: (db: R, id: Id) => Awaitable<Entry | null>
    add: (tx: W, entry: Id & Entry) => Awaitable<void>
  }
  enqueue?: (
    tx: W,
    job: { name: string; payload: Data; now: number },
    linked?: (alias: string, scheduling?: boolean) => void,
  ) => Awaitable<void>
}
/** Keep the installed methods stable without freezing a host's mutable data. */
export function connect<R, W extends R>(host: Ports<R, W>): Ports<R, W> {
  if (typeof host?.who !== "function" || typeof host.now !== "function")
    throw new TypeboundError("composition", "The host must provide who and now")
  for (const [name, fn] of Object.entries({ may: host.may, grants: host.grants, enqueue: host.enqueue })) {
    if (fn !== undefined && typeof fn !== "function")
      throw new TypeboundError("composition", "Expected a function for " + name)
  }
  const store = host.history
  if (
    store !== undefined &&
    (!store ||
      typeof store.find !== "function" ||
      typeof store.add !== "function" ||
      typeof store.terms !== "function")
  )
    throw new TypeboundError("composition", "History requires terms, find and add")
  return Object.freeze({
    who: host.who.bind(host),
    now: host.now.bind(host),
    ...(host.may && { may: host.may.bind(host) }),
    ...(host.grants && { grants: host.grants.bind(host) }),
    ...(host.enqueue && { enqueue: host.enqueue.bind(host) }),
    ...(store && {
      history: Object.freeze({
        terms: store.terms.bind(store),
        find: store.find.bind(store),
        add: store.add.bind(store),
      }),
    }),
  })
}

export type Probe = { omit?: readonly string[]; afterStep?: (request: string) => void }
export type Call<I> = { input: I; scope?: string | undefined; request?: string }
export type Header<I extends Data = Data> = {
  readonly name: string
  readonly needs: Access
  readonly input: Schema<I>
  readonly resource: (input: Data) => string | undefined
}
export type Operation<I extends Data = Data> = Header<I> & {
  readonly kind: "action"
  readonly effects: readonly Effect[]
  readonly reasons: readonly string[]
  readonly details?: {
    readonly receipt: Schema<Data>
    readonly counts: readonly string[]
    readonly result: "receipt" | "opaque"
  }
}

export async function identify<R, W extends R>(
  ports: Ports<R, W>,
  db: R,
  needs: Access,
  scope: string,
  system: boolean,
  testing?: Probe,
) {
  if (system !== (needs === "system"))
    throw new TypeboundError("composition", "Wrong entry point for system action")
  const person = await ports.who(db)
  if (system) return person === null ? { person: "system", scope } : null
  if (!person && needs !== "anyone" && !testing?.omit?.includes("who")) return null
  return { person: person ?? "", scope: needs === "anyone" || needs === "yourself" ? "" : scope }
}

export async function authorize<R, W extends R>(
  ports: Ports<R, W>,
  db: R,
  actor: { person: string; scope: string },
  op: Header,
  input: Data,
  testing?: Probe,
): Promise<May> {
  const need = op.needs
  if (need === "system" || (!actor.person && need !== "anyone" && !testing?.omit?.includes("who")))
    return { kind: "no", ask: [] }
  if (need === "anyone" || need === "yourself" || testing?.omit?.includes("may")) return { kind: "yes" }
  if (!ports.may) throw new TypeboundError("composition", "Missing policy for " + op.name)
  const on = op.resource(input)
  return ports.may(db, {
    person: actor.person,
    scope: actor.scope,
    needs: label(need),
    input,
    ...(on === undefined ? {} : { on }),
  })
}

export function label(need: Access): string {
  return typeof need === "string" ? need : need.name
}

export async function context<R, W extends R>(ports: Ports<R, W>, db: R, base: { person: string; scope: string }) {
  const now = await ports.now(db)
  if (!Number.isFinite(now)) throw new TypeboundError("request", "Invalid clock reading")
  const grants = base.scope && base.person && ports.grants ? await ports.grants(db, base) : []
  return { actor: { ...base, grants }, now }
}
