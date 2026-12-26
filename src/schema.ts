export type Data = Record<string, unknown>
export type Schema<T extends Data> = { parse: (raw: unknown) => T; readonly keys?: readonly string[] }
export type Payload<P extends Data> = keyof P extends never ? Record<string, never> : P

type Scalar = { string: string; number: number; boolean: boolean; bigint: bigint }
type Shape = Record<string, keyof Scalar>
type Values<S extends Shape> = { -readonly [P in keyof S]: Scalar[S[P]] }

export class TypeboundError extends Error {
  readonly code: "schema" | "composition" | "plan" | "receipt" | "request" | "transition"
  constructor(code: TypeboundError["code"], message: string) {
    super(message)
    this.name = "TypeboundError"
    this.code = code
  }
}

export function record(raw: unknown): raw is Data {
  if (typeof raw !== "object" || raw === null) return false
  const proto: unknown = Object.getPrototypeOf(raw)
  return proto === Object.prototype || proto === null
}

/** Validate exactly the declared keys. No coercion, defaults or silent field removal. */
export function fields<const S extends Shape>(shape: S): Schema<Values<S>> {
  const entries = Object.entries(shape)
  function matches(value: unknown): value is Values<S> {
    return (
      record(value) &&
      Reflect.ownKeys(value).length === entries.length &&
      entries.every(([key, kind]) => Object.hasOwn(value, key) && typeof value[key] === kind)
    )
  }
  return Object.freeze({
    keys: Object.freeze(Object.keys(shape)),
    parse(value: unknown) {
      if (!matches(value)) throw new TypeboundError("schema", "Expected fields " + JSON.stringify(shape))
      return value
    },
  })
}

export function named(name: string): void {
  if (!/^[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)*$/.test(name)) {
    throw new TypeboundError("composition", "Invalid name " + name)
  }
}
