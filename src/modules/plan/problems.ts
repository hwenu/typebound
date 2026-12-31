import type { App } from "#modules/language/service.js"
import type { Field, Fields } from "#modules/language/fields.js"
import type { Parts } from "#modules/language/thing.js"
import { libraryErrors } from "#modules/run/answers.js"
import { layout, setOffBy } from "./layout.js"
import type { Layout, Step } from "./types.js"

const reserved = ["id", "state", "scope", "version", "visit", "since", "ok", "error", "input", "actor", "now"]
const wellNamed = /^[a-z][A-Za-z0-9]*$/

/**
 * Everything wrong with a plan that TypeScript can't see: states nobody can reach, moves nobody
 * can make, events that go round in circles, and questions still waiting for an answer.
 */
export function problems(app: App): string[] {
  const plan = layout(app)
  return [
    ...app.undecided.map((question) => `Undecided: ${question}`),
    ...plan.mistakes,
    ...[...plan.things].flatMap(([name, parts]) => thingProblems(plan, name, parts)),
    ...[...plan.steps.values()].flatMap((step) => stepProblems(plan, step)),
    ...callProblems(plan),
    ...timeoutProblems(plan),
  ]
}

function thingProblems(plan: Layout, name: string, parts: Parts): string[] {
  const found = parts.undecided.map((question) => `Undecided (${name}): ${question}`)
  if (parts.record.name !== name) found.push(`${name} keeps a record called ${parts.record.name}. Use one name.`)
  if (!wellNamed.test(name))
    found.push(`${name} should start with a small letter and use only letters and numbers.`)
  for (const field of Object.keys(parts.record.fields)) {
    if (reserved.includes(field) || field === name)
      found.push(`${name} can't keep a field called ${field}. That name is taken.`)
    if (!wellNamed.test(field))
      found.push(`${name}.${field} should start with a small letter and use only letters and numbers.`)
  }
  for (const target of idsIn(parts.record.fields))
    if (!plan.things.has(target)) found.push(`${name} keeps the id of a ${target}, but the app has no ${target}.`)

  const reached = reachable(parts)
  for (const [state, moves] of Object.entries(parts.states)) {
    if (state !== "new" && !reached.has(state)) found.push(`Nothing leads to ${name} being ${state}.`)
    for (const [move, to] of Object.entries(moves)) {
      if (!Object.hasOwn(parts.states, to) || to === "new")
        found.push(`${name}.${move} leads to ${to}, which isn't a state.`)
      if (!Object.hasOwn(parts.operations, move))
        found.push(`${name} can ${move} from ${state}, but there's no operation for it.`)
    }
  }
  const named = [...Object.keys(parts.operations), ...Object.keys(parts.reads), ...Object.keys(parts.outside)]
  for (const twice of repeated(named)) found.push(`${name}.${twice} is the name of two different parts.`)
  if (named.includes("about")) found.push(`${name}.about is taken. Choose another name.`)
  for (const [key, read] of Object.entries(parts.reads))
    for (const state of [read.where["state"] ?? []].flat())
      if (typeof state === "string" && !Object.hasOwn(parts.states, state))
        found.push(`${name}.${key} looks for ${state}, which isn't a state.`)
  return found
}

function stepProblems(plan: Layout, step: Step): string[] {
  const { name, operation, arrows, causes } = step
  const found: string[] = []
  if (!arrows.size) found.push(`${name} isn't a move from any state.`)
  if (operation.creates !== arrows.has("new"))
    found.push(`${name} should ${arrows.has("new") ? "use create()" : "be a move from new"}.`)
  if (operation.creates && arrows.size > 1)
    found.push(`${name} makes a new ${step.thing}, so it can't also be a move from another state.`)
  if (operation.emits.record.name !== step.thing)
    found.push(`${name} emits ${operation.emits.tag}, which is about a ${operation.emits.record.name}.`)
  if (operation.who.every((role) => role.role === "system") && !causes.length)
    found.push(`Nobody can ask for ${name}, and nothing sets it off.`)
  if (setOffBy(step).includes(step)) found.push(`${name} ends up setting itself off again.`)
  for (const target of idsIn(operation.input))
    if (!plan.things.has(target))
      found.push(`${name} asks for the id of a ${target}, but the app has no ${target}.`)
  const tags = operation.refuse.map(({ error }) => error.tag)
  for (const tag of repeated(tags)) found.push(`${name} refuses with ${tag} twice.`)
  for (const tag of tags)
    if (libraryErrors.includes(tag))
      found.push(`${name} declares ${tag}, but the library already has an error with that name.`)
  return found
}

/** Wherever an outside call can start, each of its three endings must have somewhere to land. */
function callProblems(plan: Layout): string[] {
  return [...plan.calls.values()].flatMap((call) => {
    const starts = [...plan.steps.values()].filter((step) => step.operation.emits === call.outside.after)
    if (!starts.length) return [`Nothing emits ${call.outside.after.tag}, so ${call.name} would never start.`]
    const states = new Set(starts.flatMap((step) => [...step.arrows.values()]))
    const endings = [...new Set([call.worked, call.refused, call.noAnswer])]
    const stuck = [...states].flatMap((state) =>
      endings
        .filter((ending) => !ending.arrows.has(state))
        .map((ending) => `${call.name} starts in ${state}, but ${ending.name} can't be made from there.`),
    )
    return [...stuck, ...endings.flatMap((ending) => needsSystem(ending, call.name))]
  })
}

/** No person is behind a deadline or an outside answer, so the app itself has to be allowed. */
function needsSystem(step: Step, cause: string): string[] {
  const allowed = step.operation.who.some((role) => role.role === "system" && role.field === null)
  return allowed ? [] : [`${cause} sets off ${step.name}, so its \`who\` has to include system.`]
}

function timeoutProblems(plan: Layout): string[] {
  return plan.timeouts.flatMap(({ thing, state, step, after }) => [
    ...(plan.things.get(thing)?.states[state]
      ? []
      : [`${thing} has a deadline for ${state}, which isn't a state.`]),
    ...(step.arrows.has(state)
      ? []
      : [`${thing} runs out of time in ${state}, but ${step.name} can't be made from there.`]),
    ...(Object.keys(step.operation.input).length
      ? [`${step.name} needs input, so a deadline can't make it.`]
      : []),
    ...needsSystem(step, "a deadline"),
    ...(after > 0 ? [] : [`${thing} needs a deadline longer than nothing for ${state}.`]),
  ])
}

export function reachable(parts: Parts): Set<string> {
  const reached = new Set<string>()
  const waiting = ["new"]
  for (let state = waiting.pop(); state !== undefined; state = waiting.pop())
    for (const to of Object.values(parts.states[state] ?? {}))
      if (!reached.has(to)) {
        reached.add(to)
        waiting.push(to)
      }
  return reached
}

function idsIn(fields: Fields): string[] {
  return Object.values(fields).flatMap(idsOf)
}

function idsOf(field: Field): string[] {
  return [
    ...(field.thing ? [field.thing] : []),
    ...(field.of ? idsOf(field.of) : []),
    ...idsIn(field.fields ?? {}),
  ]
}

function repeated(names: readonly string[]): string[] {
  return [...new Set(names.filter((name, position) => names.indexOf(name) !== position))]
}
