import { named, TypeboundError, type Data, type Payload, type Schema } from "./schema.js"

export type Awaitable<T> = Promise<T> | T
export type Key<K extends string, N extends string = string> = {
  readonly kind: K
  readonly name: N
  readonly key: symbol
}
function token<const K extends string, const N extends string>(kind: K, name: N): Key<K, N> {
  named(name)
  return Object.freeze({ kind, name, key: Symbol(name) })
}

const gates = Object.freeze({ anyone: true, yourself: true, membership: true, system: true })
export type Gate = keyof typeof gates
export const isGate = (name: string) => Object.hasOwn(gates, name)

export function permission<const N extends string>(
  name: N & (N extends Gate ? never : unknown),
): Key<"permission", N> {
  if (isGate(name)) throw new TypeboundError("composition", "Reserved access rule " + name)
  return token("permission", name)
}

export type Event<N extends string, P extends Data> = Key<"event", N> & {
  readonly payload: Schema<P>
  readonly emit: (data: Payload<P>) => Message<"event", N>
}
export type Message<K extends "event" | "job", N extends string = string> = {
  readonly kind: K
  readonly source: Key<K, N>
  readonly payload: Data
}

export function event<const N extends string, P extends Data>(name: N, payload: Schema<P>): Event<N, P> {
  const source = token("event", name)
  return Object.freeze({
    ...source,
    payload,
    emit(data: Payload<P>): Message<"event", N> {
      return { kind: "event", source, payload: payload.parse(data) }
    },
  })
}

export function job<const N extends string, P extends Data>(name: N, payload: Schema<P>) {
  const source = token("job", name)
  return Object.freeze({
    ...source,
    payload,
    enqueue(data: Payload<P>): Message<"job", N> {
      return { kind: "job", source, payload: payload.parse(data) }
    },
  })
}

export type Write<W, N extends string, A, O> = Key<"write", N> & ((args: A) => Command<W, N, O>)
export type Command<W, N extends string = string, O = unknown> = {
  readonly kind: "write"
  readonly source: Key<"write", N>
  readonly execute: (tx: W) => Awaitable<O>
}
type Saved<W, N extends string, O> = Omit<Command<W, N, O>, "kind"> & { readonly kind: "save" }

export function writes<W>() {
  return function write<const N extends string, A, O>(
    name: N,
    run: (tx: W, args: A) => Awaitable<O>,
  ): Write<W, N, A, O> {
    const source = token("write", name)
    function prepare(args: A): Command<W, N, O> {
      return { kind: "write", source, execute: (tx) => run(tx, args) }
    }
    Object.defineProperty(prepare, "name", { value: name, writable: true })
    return Object.freeze(Object.assign(prepare, source))
  }
}

export function save<W, N extends string, O extends Data>(command: Command<W, N, O>): Saved<W, N, O> {
  return { ...command, kind: "save" }
}

export type Effect = Key<"write"> | ((Key<"event"> | Key<"job">) & { readonly payload?: Schema<Data> })
type Names<E extends readonly Effect[], K extends string> = Extract<E[number], { kind: K }>["name"]
export type Followup<W, E extends readonly Effect[] = readonly Effect[]> =
  Command<W, Names<E, "write">> | Message<"job", Names<E, "job">>
export type Step<W, E extends readonly Effect[] = readonly Effect[], T extends Data = Data> =
  Followup<W, E> | Saved<W, Names<E, "write">, T> | Message<"event", Names<E, "event">>
