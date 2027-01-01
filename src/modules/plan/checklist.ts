import type { App } from "#modules/language/service.js"
import type { WideEvent } from "#modules/signals/types.js"
import { layout } from "./layout.js"
import type { Layout } from "./types.js"

/** One thing the plan says can happen, so a test should make it happen. */
export type Case = { readonly name: string; readonly seen: (event: WideEvent) => boolean }

/** Every case the plan implies. Nobody has to think of them, and nobody can leave one out. */
export function checklist(app: App): Case[] {
  const plan = layout(app)
  return [...operationCases(plan), ...readCases(plan), ...callCases(plan), ...deadlineCases(plan)]
}

/** The cases your tests haven't made happen yet, going by the signals they gave off. */
export function untested(app: App, events: readonly WideEvent[]): string[] {
  const real = events.filter((event) => !event.could)
  return checklist(app)
    .filter((one) => !real.some(one.seen))
    .map((one) => one.name)
}

function operationCases({ steps, timeouts }: Layout): Case[] {
  return [...steps.values()].flatMap((step) => {
    const { name, operation, arrows, causes } = step
    const asked = operation.who.some((role) => role.role !== "system")
    const declared = operation.refuse.map(({ error: { tag } }): Case => ({
      name: `${name} says ${tag}`,
      seen: (event) => event.outcome === tag && (event.in ?? event.name) === name,
    }))
    // Running out of time has a case of its own.
    const deadlines = timeouts.filter((timeout) => timeout.step === step).length
    const set =
      causes.length > deadlines
        ? [{ name: `${name} is set off`, seen: (event: WideEvent) => event.then.includes(name) }]
        : []
    if (!asked) return [...set, ...declared]
    const mine =
      (outcome: string, more: (event: WideEvent) => boolean = () => true) =>
      (event: WideEvent) =>
        event.kind === "operation" &&
        event.name === name &&
        event.in === null &&
        event.outcome === outcome &&
        more(event)
    const works = [...arrows.keys()].map((from): Case => ({
      name: `${name} works from ${from}`,
      seen: mine("done", (event) => event.from === from && !event.repeat),
    }))
    const cases: Case[] = [
      ...works,
      ...declared,
      { name: `${name} refuses somebody who isn't allowed`, seen: mine("NotAllowed") },
      {
        name: `${name} happens once when the same request is sent twice`,
        seen: mine(operation.replay === "refuse" ? "RequestRepeated" : "done", (event) => event.repeat),
      },
    ]
    if (!operation.creates) cases.push({ name: `${name} refuses in the wrong state`, seen: mine("WrongState") })
    if (Object.keys(operation.input).length)
      cases.push({ name: `${name} refuses bad input`, seen: mine("BadInput") })
    if (operation.who.some((role) => role.field))
      cases.push({
        name: `${name} refuses somebody else's`,
        seen: mine("NotFound", (event) => event.because === "not theirs"),
      })
    return [...cases, ...set]
  })
}

function readCases({ reads }: Layout): Case[] {
  return [...reads.keys()].flatMap((name) => [
    { name: `${name} answers`, seen: (event) => event.name === name && event.outcome === "done" },
    {
      name: `${name} refuses somebody who isn't allowed`,
      seen: (event) => event.name === name && event.outcome === "NotAllowed",
    },
  ])
}

function callCases({ calls }: Layout): Case[] {
  return [...calls.keys()].flatMap((name) =>
    ["worked", "refused", "noAnswer"].map((outcome) => ({
      name: `${name} ends as ${outcome}`,
      seen: (event: WideEvent) => event.kind === "outside" && event.name === name && event.outcome === outcome,
    })),
  )
}

function deadlineCases({ timeouts }: Layout): Case[] {
  return timeouts.map(({ thing, state, step }) => ({
    name: `${thing} runs out of time in ${state}`,
    seen: (event) =>
      event.kind === "deadline" && event.name === step.name && event.from === state && event.outcome === "done",
  }))
}
