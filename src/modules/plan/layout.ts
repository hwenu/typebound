import type { Operation } from "#modules/language/operation.js"
import type { Fields } from "#modules/language/fields.js"

import type { App, Link } from "#modules/language/service.js"
import type { ErrorOf } from "#modules/language/error.js"
import type { Parts } from "#modules/language/thing.js"
import type { Step, Call, Layout, Reading, Timeout } from "./types.js"

const known = new WeakMap<App, Layout>()

/** Join up the whole plan once: who leads to what, and what set it off. */
export function layout(app: App): Layout {
  const found = known.get(app) ?? build(app)
  known.set(app, found)
  return found
}

function build(app: App): Layout {
  const mistakes: string[] = []
  const things = new Map(Object.entries(app.things).map(([name, thing]) => [name, thing.about]))
  const steps = new Map<string, Step>()
  const byOperation = new Map<Operation, Step>()
  for (const [thing, parts] of things)
    for (const [move, operation] of Object.entries(parts.operations)) {
      const step = {
        name: `${thing}.${move}`,
        thing,
        move,
        operation,
        arrows: arrowsFor(parts, move),
        then: [],
        causes: [],
      }
      if (byOperation.has(operation))
        mistakes.push(`${step.name} is already used as ${byOperation.get(operation)?.name}.`)
      steps.set(step.name, step)
      byOperation.set(operation, step)
    }

  function stepOf(operation: Operation, usedBy: string) {
    const step = byOperation.get(operation)
    if (!step) mistakes.push(`${usedBy} uses "${operation.does}", which isn't part of any thing in the app.`)
    return step
  }

  for (const link of app.when) {
    const step = stepOf(link.then, `"When ${link.event.tag}"`)
    if (!step) continue
    const emitters = [...steps.values()].filter((one) => one.operation.emits === link.event)
    if (!emitters.length) mistakes.push(`Nothing emits ${link.event.tag}, so ${step.name} would never happen.`)
    const field = fieldFor(link, step, mistakes)
    for (const emitter of emitters) emitter.then.push({ step, link, field })
    step.causes.push(link.event.tag)
  }

  const calls = new Map<string, Call>()
  const timeouts: Timeout[] = []
  const reads = new Map<string, Reading>()
  for (const [thing, parts] of things) {
    for (const [key, read] of Object.entries(parts.reads))
      reads.set(`${thing}.${key}`, { name: `${thing}.${key}`, thing, read })
    for (const [key, outside] of Object.entries(parts.outside)) {
      const name = `${thing}.${key}`
      const [worked, refused, noAnswer] = [outside.worked, outside.refused, outside.noAnswer].map((op) =>
        stepOf(op, name),
      )
      if (!worked || !refused || !noAnswer) continue
      calls.set(name, { name, thing, outside, worked, refused, noAnswer })
      for (const step of new Set([worked, refused, noAnswer])) step.causes.push(name)
    }
    for (const [state, timeout] of Object.entries(parts.timeouts)) {
      const step = timeout && stepOf(timeout[1], `The deadline for ${thing} in ${state}`)
      if (!timeout || !step) continue
      timeouts.push({ thing, state, after: timeout[0], step })
      step.causes.push(`time running out in ${state}`)
    }
  }
  return { app, things, steps, reads, calls, timeouts, mistakes }
}

function arrowsFor(parts: Parts, move: string) {
  const arrows = new Map<string, string>()
  for (const [state, moves] of Object.entries(parts.states)) {
    const to = moves[move]
    if (to !== undefined) arrows.set(state, to)
  }
  return arrows
}

/** Which field says what the next operation is done to. */
function fieldFor(link: Link, step: Step, mistakes: string[]): string | null {
  const from = link.event.record
  const to = step.operation.record
  if (step.operation.creates || (!link.each && from.name === to.name)) return null
  const fields = link.each ? to.fields : pick(from.fields, link.event.carries)
  const wanted = link.each ? from.name : to.name
  const options = Object.keys(fields).filter((name) => fields[name]?.thing === wanted)
  const field = link.by ?? (options.length === 1 ? options[0] : undefined)
  if (field !== undefined && options.includes(field)) return field
  const holder = link.each ? to.name : link.event.tag
  mistakes.push(
    options.length
      ? `${holder} has more than one id of a ${wanted} (${options.join(", ")}). Say which one with { by }.`
      : `${holder} doesn't have the id of a ${wanted}, so ${step.name} wouldn't know what to change.`,
  )
  return null
}

function pick(fields: Fields, names: readonly string[]): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([name]) => names.includes(name)))
}

/** Every operation this one sets off, directly or not, in order. */
export function setOffBy(step: Step, seen = new Set<Step>()): Step[] {
  return step.then.flatMap(({ step: next }) => {
    if (seen.has(next)) return []
    seen.add(next)
    return [next, ...setOffBy(next, seen)]
  })
}

/** Every declared error a caller of this operation can get, and which operation says it. */
export function errorsOf(step: Step): { error: ErrorOf; from: Step }[] {
  return [step, ...setOffBy(step)].flatMap((from) => from.operation.refuse.map(({ error }) => ({ error, from })))
}

/** The states a thing can have moved on to while an outside call is still running. */
export function movedOn({ steps, things }: Layout, { name, thing, outside, worked }: Call): string[] {
  const starts = [...steps.values()].filter((step) => step.operation.emits === outside.after)
  const reached = new Set(starts.flatMap((step) => [...step.arrows.values()]))
  const moves = [...steps.values()].filter((step) => step.thing === thing && !onlyFrom(step, name))
  for (const state of reached)
    for (const step of moves) {
      const to = step.arrows.get(state)
      if (to !== undefined) reached.add(to)
    }
  return Object.keys(things.get(thing)?.states ?? {}).filter(
    (state) => reached.has(state) && !worked.arrows.has(state),
  )
}

/** A move only this call can make can't happen while it is still running. */
function onlyFrom({ operation, causes }: Step, call: string) {
  return operation.who.every(({ role }) => role === "system") && causes.every((cause) => cause === call)
}
