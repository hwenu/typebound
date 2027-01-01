import type { App } from "#modules/language/service.js"
import type { Parts } from "#modules/language/thing.js"
import { errorsOf, layout, movedOn } from "./layout.js"
import type { Call, Layout, Step } from "./types.js"
import { problems, reachable } from "./problems.js"
import { duration, fieldsWords, listed, mark, setWords, whoWords } from "./internal/words.js"

/**
 * The whole plan in plain English, as Markdown. This is what a person reads before saying yes.
 * `typebound approve` saves it, and `typebound check` fails when the plan stops matching it.
 */
export function readback(app: App): string {
  const plan = layout(app)
  const wrong = problems(app)
  return (
    [
      `# ${app.name}`,
      ...(wrong.length ? ["## Not ready yet", bullets(wrong)] : []),
      ...(app.when.length ? ["## What leads to what", bullets(leads(plan))] : []),
      ...[...plan.things].flatMap(([name, parts]) => thingWords(plan, name, parts)),
    ].join("\n\n") + "\n"
  )
}

function bullets(lines: readonly string[]) {
  return lines.map((line) => `- ${line}`).join("\n")
}

function leads({ app, steps }: Layout): string[] {
  const nameOf = (operation: unknown) =>
    [...steps.values()].find((step) => step.operation === operation)?.name ?? "something missing"
  return app.when.map(({ event, then, each }) => {
    const target = each
      ? `${nameOf(then)} for every ${then.record.name} of that ${event.record.name} that can`
      : nameOf(then)
    return `When **${event.tag}**, do ${target}.`
  })
}

function thingWords(plan: Layout, name: string, parts: Parts): string[] {
  const steps = [...plan.steps.values()].filter((step) => step.thing === name)
  const reads = [...plan.reads.values()].filter((reading) => reading.thing === name)
  const calls = [...plan.calls.values()].filter((call) => call.thing === name)
  const ends = [...reachable(parts)].filter((state) => !Object.keys(parts.states[state] ?? {}).length)
  const deadlines = plan.timeouts.filter((timeout) => timeout.thing === name)
  return [
    `## ${name}`,
    `Keeps ${fieldsWords(parts.record.fields)}.`,
    diagram(parts),
    [
      ends.length ? `It ends as ${listed(ends, "or")}.` : "It never ends.",
      ...deadlines.map(({ state, after, step }) => `After ${duration(after)} in ${state}: ${step.name}.`),
    ].join(" "),
    ...steps.map(stepWords),
    ...calls.map((call) => callWords(plan, call)),
    ...reads.map(({ name, read }) => {
      const gives =
        read.answer === "worked out"
          ? `Gives ${fieldsWords(read.gives)}, worked out **by code**.`
          : `Shows ${listed(read.shows.map((field) => `\`${field}\``))}.`
      return paragraph(
        `### ${name}`,
        "Changes nothing.",
        read.does,
        whoWords(read.who),
        asks(read.input),
        whereWords(read.where),
        gives,
      )
    }),
  ]
}

function paragraph(heading: string, ...sentences: string[]) {
  return `${heading}\n\n${sentences.filter(Boolean).join(" ")}`
}

function asks(input: Step["operation"]["input"]) {
  return Object.keys(input).length ? `Asks for ${fieldsWords(input)}.` : ""
}

function whereWords(where: { readonly [field: string]: unknown }) {
  const words = Object.entries(where).map(([field, wanted]) => {
    if (field === "state") return `it is ${listed([wanted].flat().map(String), "or")}`
    if (wanted === "actor") return `\`${field}\` is whoever asked`
    return wanted === "input"
      ? `\`${field}\` matches the input`
      : `\`${field}\` is ${JSON.stringify(Reflect.get(Object(wanted), "fixed"))}`
  })
  return words.length ? `Finds every one where ${listed(words)}.` : ""
}

function stepWords(step: Step): string {
  const { name, operation, arrows, causes, then } = step
  const moves = [...arrows].map(([from, to]) => (from === to ? `stays ${to}` : `${from} → ${to}`))
  const refusals = operation.refuse.map(({ error, rule }) => {
    const details = Object.keys(error.fields)
    return `**${error.tag}**${details.length ? ` (${details.join(", ")})` : ""} when \`${rule.name || "a rule"}\` [${mark(rule)}]`
  })
  const passedOn = errorsOf(step).filter(({ from }) => from !== step)
  return paragraph(
    `### ${name}`,
    `${moves.join(", ")}.`,
    operation.does,
    whoWords(operation.who),
    causes.length ? `Set off by ${listed(causes)}.` : "",
    asks(operation.input),
    refusals.length ? `Says no with ${listed(refusals, "or")}.` : "",
    passedOn.length
      ? `Can also be stopped by ${listed(
          passedOn.map(({ error, from }) => `**${error.tag}** from ${from.name}`),
          "or",
        )}.`
      : "",
    setWords(operation.sets),
    operation.replay === "refuse"
      ? "Sending the same request again says **RequestRepeated** instead of returning the first answer."
      : "",
    `Then **${operation.emits.tag}**${then.length ? `, which sets off ${listed(then.map((next) => next.step.name))}` : ""}.`,
  )
}

function callWords(plan: Layout, call: Call): string {
  const { name, thing, outside, worked, refused, noAnswer } = call
  const unsure =
    outside.ifUnsure === "look" ? "looks up what happened and never sends twice" : "sends the same key again"
  const late = movedOn(plan, call)
  return paragraph(
    `### ${name}`,
    "Talks to the outside world.",
    outside.does,
    `Starts after **${outside.after.tag}**.`,
    outside.sends.length
      ? `It sees only ${listed(outside.sends.map((field) => `\`${field}\``))}.`
      : "It sees only the id.",
    Object.keys(outside.gives).length ? `It gives back ${fieldsWords(outside.gives)}.` : "",
    `Worked: ${worked.name}. Refused: ${refused.name}. No answer: ${noAnswer.name}.`,
    `After ${duration(outside.within)} without an answer it ${unsure}. If it still can't tell after five more tries, that counts as no answer.`,
    late.length
      ? `If the ${thing} is ${listed(late, "or")} by the time it answers, the answer is saved in the history and nothing moves.`
      : "",
  )
}

/** The states as a Mermaid diagram, which GitHub draws. */
export function diagram(parts: Parts): string {
  const arrows = Object.entries(parts.states).flatMap(([from, moves]) =>
    Object.entries(moves).map(([move, to]) => `  ${from === "new" ? "[*]" : from} --> ${to}: ${move}`),
  )
  return ["```mermaid", "stateDiagram-v2", ...arrows, "```"].join("\n")
}
