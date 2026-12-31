/** The kinds of value a thing can keep, an input can take and an error can carry. */
export type Kind =
  | "text"
  | "number"
  | "integer"
  | "boolean"
  | "time"
  | "person"
  | "choice"
  | "list"
  | "group"
  | "id"

/**
 * One field. `Value` is what is stored. `Input` can leave out optional fields in a group.
 * `Mark` remembers how it was described, so the plan can check that an id points at the right thing.
 */
export type Field<Value = unknown, Mark extends string = string, Input = Value> = {
  readonly kind: Kind
  readonly optional?: true
  readonly unique?: true
  readonly logged?: true
  readonly note?: string
  readonly choices?: readonly string[]
  readonly of?: Field
  readonly fields?: Fields
  readonly thing?: string
  readonly "~"?: { value: Value; mark: Mark; input: Input }
}
export type Fields = { readonly [name: string]: Field }

export type ValueOf<F> = F extends Field<infer V, string, unknown> ? V : never
type InputValue<F> = F extends Field<unknown, string, infer I> ? I : never
type MarkOf<F> = F extends Field<unknown, infer M> ? M : never

/** The names of the fields that carry a mark, such as every id of a task. */
export type Marked<F, M extends string> = {
  [K in keyof F]: M extends MarkOf<F[K]> ? K : never
}[keyof F] &
  string
export type Required<F> = Exclude<keyof F & string, Marked<F, "optional">>

type Flat<T> = { [K in keyof T]: T[K] } & {}
/** Every field, as it is stored. An optional field that is empty is null. */
export type Values<F extends Fields> = Flat<{ readonly [K in keyof F]: ValueOf<F[K]> }>
type WithOptionalFields<F extends Fields, V extends Record<keyof F, unknown>> = Flat<
  Pick<V, Required<F>> & Partial<Pick<V, Marked<F, "optional">>>
>
/** A step can supply another step's input directly. Its groups already have every field. */
export type InputOf<F extends Fields> = WithOptionalFields<F, Values<F>>
/** Parsing fills in missing optional fields, even inside groups and lists. */
export type ClientInput<F extends Fields> = WithOptionalFields<F, { readonly [K in keyof F]: InputValue<F[K]> }>

/** Words. Blank text is refused: use optional(text) when it can be empty. */
export const text: Field<string, "text"> = { kind: "text" }
export const number: Field<number, "number"> = { kind: "number" }
export const integer: Field<number, "integer"> = { kind: "integer" }
export const boolean: Field<boolean, "boolean"> = { kind: "boolean" }
/** A moment, in milliseconds since 1970. */
export const time: Field<number, "time"> = { kind: "time" }
/** The id of somebody who uses the app. */
export const person: Field<string, "person"> = { kind: "person" }

/** The id of a thing, by the thing's name. */
export function id<const N extends string>(thing: N): Field<string, `id:${N}`> {
  return { kind: "id", thing }
}

export function choice<const C extends readonly [string, ...string[]]>(...choices: C): Field<C[number], "choice"> {
  return { kind: "choice", choices }
}

export function list<V, I = V>(of: Field<V, string, I>): Field<readonly V[], "list", readonly I[]> {
  return { kind: "list", of }
}

/** Several values kept together, such as one line of an invoice. */
export function group<const F extends Fields>(fields: F): Field<Values<F>, "group", ClientInput<F>> {
  return { kind: "group", fields }
}

/** An empty value is null. Only a named field can also be omitted. */
export function optional<V, M extends string, I = V>(
  field: Field<V, M, I>,
): Field<V | null, M | "optional", I | null> {
  return { ...remarked(field), optional: true }
}

/** No two things can share this value. The second one is refused as Taken. */
export function unique<V, M extends string, I = V>(field: Field<V, M, I>): Field<V, M | "unique", I> {
  return { ...remarked(field), unique: true }
}

/** Safe to put in telemetry. Every other field stays out of it. */
export function logged<V, M extends string, I = V>(field: Field<V, M, I>): Field<V, M, I> {
  return { ...field, logged: true }
}

/** Say what a field means. Agents, the command line and the plan all show this. */
export function described<V, M extends string, I = V>(field: Field<V, M, I>, note: string): Field<V, M, I> {
  return { ...field, note }
}

function remarked({ "~": _, ...field }: Field) {
  return field
}

export type Problem = { readonly field: string; readonly needs: string }
export type Parsed = { ok: true; value: Record<string, unknown> } | { ok: false; problems: Problem[] }

/** Check a value from outside against its fields. Nothing is guessed, converted or dropped. */
export function parse(fields: Fields, raw: unknown): Parsed {
  const problems: Problem[] = []
  const value = parseGroup(fields, raw ?? {}, "", problems)
  return problems.length ? { ok: false, problems } : { ok: true, value }
}

function parseGroup(fields: Fields, raw: unknown, path: string, problems: Problem[]) {
  const value: Record<string, unknown> = {}
  if (!isRecord(raw)) {
    problems.push({ field: path || "input", needs: "an object" })
    return value
  }
  for (const name of Object.keys(raw))
    if (!Object.hasOwn(fields, name))
      problems.push({ field: path + name, needs: "to be left out: it isn't in the plan" })
  for (const [name, field] of Object.entries(fields)) {
    const given = Object.hasOwn(raw, name) ? raw[name] : undefined
    value[name] = parseField(field, given, path + name, problems)
  }
  return value
}

function parseField(field: Field, raw: unknown, path: string, problems: Problem[]): unknown {
  if (raw === undefined || raw === null) {
    if (!field.optional) problems.push({ field: path, needs: needs(field) })
    return null
  }
  if (field.kind === "list" && field.of && Array.isArray(raw)) {
    const { of } = field
    return raw.map((item, position) => parseField(of, item, `${path}[${position}]`, problems))
  }
  if (field.kind === "group" && field.fields) return parseGroup(field.fields, raw, path + ".", problems)
  if (!fits(field, raw)) problems.push({ field: path, needs: needs(field) })
  return raw
}

function fits(field: Field, raw: unknown) {
  switch (field.kind) {
    case "text":
    case "person":
    case "id":
      return typeof raw === "string" && raw.trim() !== ""
    case "number":
      return Number.isFinite(raw)
    case "integer":
      return Number.isSafeInteger(raw)
    case "time":
      return Number.isSafeInteger(raw)
    case "boolean":
      return typeof raw === "boolean"
    case "choice":
      return typeof raw === "string" && field.choices?.includes(raw) === true
    case "list":
    case "group":
      return false
  }
}

/** What a field needs, in plain words. */
export function needs(field: Field): string {
  switch (field.kind) {
    case "text":
      return "text"
    case "number":
      return "a number"
    case "integer":
      return "a whole number"
    case "boolean":
      return "true or false"
    case "time":
      return "a time in milliseconds"
    case "person":
      return "a person's id"
    case "id":
      return `the id of a ${field.thing}`
    case "choice":
      return "one of " + field.choices?.join(", ")
    case "list":
      return "a list" + (field.of ? `, each ${needs(field.of)}` : "")
    case "group":
      return "a group of " + Object.keys(field.fields ?? {}).join(", ")
  }
}

type Direction = "input" | "output"

/** Optional fields can be omitted on input. On output they are always present, possibly null. */
export function schema(fields: Fields, direction: Direction = "input") {
  return {
    type: "object",
    properties: Object.fromEntries(
      Object.entries(fields).map(([name, field]) => [name, fieldSchema(field, direction)]),
    ),
    required: Object.keys(fields).filter((name) => direction === "output" || !fields[name]?.optional),
    additionalProperties: false,
  }
}

function fieldSchema(field: Field, direction: Direction): Record<string, unknown> {
  const about = field.note ?? (["id", "person", "time"].includes(field.kind) ? needs(field) : undefined)
  const kind = kindSchema(field, direction)
  const value = field.optional ? { anyOf: [kind, { type: "null" }] } : kind
  return { ...value, ...(about && { description: about }) }
}

function kindSchema(field: Field, direction: Direction): Record<string, unknown> {
  switch (field.kind) {
    case "text":
    case "person":
    case "id":
      return { type: "string", minLength: 1 }
    case "number":
    case "integer":
    case "boolean":
      return { type: field.kind }
    case "time":
      return { type: "integer" }
    case "choice":
      return { type: "string", enum: field.choices }
    case "list":
      return { type: "array", items: field.of ? fieldSchema(field.of, direction) : {} }
    case "group":
      return schema(field.fields ?? {}, direction)
  }
}

/** Only the fields the plan marked as safe for telemetry. */
export function loggedOnly(fields: Fields, values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([name]) => fields[name]?.logged))
}

export function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw)
}
