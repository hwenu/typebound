export type Data = Record<string, unknown>
export type Schema<T extends Data> = { parse: (raw: unknown) => T; readonly keys?: readonly string[] }
export type Payload<P extends Data> = keyof P extends never ? Record<string, never> : P

export type ShapeDescription =
  | "opaque"
  | readonly {
      readonly name: string
      readonly type: "string" | "number" | "boolean" | "bigint" | "int64" | "bytes" | "null"
      readonly optional: boolean
    }[]
const shapes = new WeakMap<object, ShapeDescription>()
export function rememberShape<T extends object>(schema: T, description: Exclude<ShapeDescription, "opaque">): T {
  shapes.set(
    schema,
    Object.freeze(
      [...description]
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
        .map((field) => Object.freeze(field)),
    ),
  )
  return schema
}
export function describeShape(schema?: Schema<Data>): ShapeDescription {
  return (schema && shapes.get(schema)) || "opaque"
}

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
  return rememberShape(
    Object.freeze({
      keys: Object.freeze(Object.keys(shape)),
      parse(value: unknown) {
        if (!matches(value)) throw new TypeboundError("schema", "Expected fields " + JSON.stringify(shape))
        return value
      },
    }),
    entries.map(([name, type]) => ({ name, type, optional: false })),
  )
}

export function named(name: string): void {
  if (!/^[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)*$/.test(name)) {
    throw new TypeboundError("composition", "Invalid name " + name)
  }
}
