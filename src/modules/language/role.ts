/**
 * Who may ask. `Named` is the field a person must be named in,
 * so a worker can only submit the run that is theirs.
 */
export type Role<Name extends string = string, Named extends string = string> = {
  readonly role: Name
  readonly agent: boolean
  readonly field: Named | null
}
export type RoleMaker<Name extends string> = Role<Name, never> & {
  /** Only the person named in this field of the thing. */
  readonly namedIn: <const F extends string>(field: F) => Role<Name, F>
}

/** Add `{ agent: true }` when an AI agent can hold this role. Only those roles get tools. */
export function role<const Name extends string>(name: Name, options: { agent?: boolean } = {}): RoleMaker<Name> {
  const agent = options.agent ?? false
  return { role: name, agent, field: null, namedIn: (field) => ({ role: name, agent, field }) }
}

/**
 * The app itself. Nobody can ask for these: only an event, a deadline or an outside answer causes them.
 * `system.namedIn("worker")` also checks that the person behind the event is the one named there.
 */
export const system: RoleMaker<"system"> = role("system")

export type Actor = {
  readonly id: string
  readonly roles: readonly string[]
  /** The company or workspace this person is working in. They never see another one's things. */
  readonly scope?: string
}
