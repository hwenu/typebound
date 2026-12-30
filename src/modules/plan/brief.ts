import type { App } from "#modules/language/service.js"
import type { Fields } from "#modules/language/fields.js"
import { gaps, type Gap } from "./gaps.js"
import { layout } from "./layout.js"
import { fieldsWords, listed } from "./internal/words.js"

/** Everything somebody needs to fill one gap, and nothing else. Give one to each implementing agent. */
export function brief(app: App, name: string): string {
  const gap = gaps(app).find((one) => one.name === name)
  if (!gap)
    return `The plan has no gap called ${name}. It needs code for ${listed(gaps(app).map((one) => one.name)) || "nothing"}.\n`
  return (
    [
      `# Write the code for ${name}`,
      ...(gap.kind === "operation"
        ? operationBrief(app, gap)
        : gap.kind === "read"
          ? readBrief(app, gap)
          : outsideBrief(app, gap)),
      "## Rules",
      [
        `- Export a function or adapter called \`${gap.part}\`, typed as \`Work<typeof ${gap.part}Plan>\`. If it compiles, its shape is right.`,
        "- Don't change the plan. If the plan is wrong or unclear, stop and say so.",
        "- Don't add logging, metrics or checks on who is asking. They already happen.",
      ].join("\n"),
    ].join("\n\n") + "\n"
  )
}

function given(fields: Fields) {
  return Object.keys(fields).length ? fieldsWords(fields) : "nothing"
}

function code(gap: Gap, primitive: string, body: string) {
  return [
    `Put this in \`work.ts\`:`,
    [
      "```ts",
      'import type { Work } from "typebound"',
      `import type { ${gap.part} as ${gap.part}Plan } from "./${primitive}.ts"`,
      "",
      body,
      "```",
    ].join("\n"),
  ]
}

function operationBrief(app: App, gap: Gap): string[] {
  const step = layout(app).steps.get(gap.name)
  if (!step) return []
  const { operation } = step
  const { record, input, sets, creates, refuse } = operation
  const fields = Object.fromEntries(Object.entries(record.fields).filter(([field]) => sets[field] === "work"))
  const names = Object.keys(fields).join(", ")
  const seen = creates ? "input, actor, now, id" : `${record.name}, input, actor, now`
  return [
    operation.does,
    ...code(
      gap,
      creates ? "creates" : "operations",
      `export const ${gap.part}: Work<typeof ${gap.part}Plan> = ({ ${seen} }) => ({ ${names} })`,
    ),
    `Work out ${fieldsWords(fields)}.`,
    [
      `- You get \`input\`: ${given(input)}.`,
      ...(creates ? [] : [`- You get \`${record.name}\`, as it was before: ${given(record.fields)}.`]),
      refuse.length
        ? `- Already checked before your code runs: ${listed(refuse.map(({ error }) => error.tag))}.`
        : "- Who is asking and the state are already checked before your code runs.",
      "- It runs in the middle of a save, so it can't wait for anything. If it needs the network, the plan needs an outside call.",
    ].join("\n"),
  ]
}

function readBrief(app: App, gap: Gap): string[] {
  const reading = layout(app).reads.get(gap.name)
  if (!reading) return []
  const { does, input, gives } = reading.read
  return [
    does,
    ...code(
      gap,
      "reads",
      `export const ${gap.part}: Work<typeof ${gap.part}Plan> = async ({ input, actor, now, get, find }) => ({ ${Object.keys(gives).join(", ")} })`,
    ),
    [
      `- You get \`input\`: ${given(input)}.`,
      `- Give back ${given(gives)}.`,
      "- `get(Record, id)` and `find(Record, where)` look things up. You can't change anything.",
    ].join("\n"),
  ]
}

function outsideBrief(app: App, gap: Gap): string[] {
  const call = layout(app).calls.get(gap.name)
  if (!call) return []
  const { does, sends, gives, ifUnsure, record } = call.outside
  const sent = Object.fromEntries(Object.entries(record.fields).filter(([field]) => sends.includes(field)))
  const functions = gap.functions.map(
    (name) => `  async ${name}({ ${name === "send" ? "sends, " : ""}key, signal, traceparent }) {},`,
  )
  return [
    does,
    ...code(
      gap,
      "outside",
      [`export const ${gap.part}: Work<typeof ${gap.part}Plan> = {`, ...functions, "}"].join("\n"),
    ),
    [
      `- You can see \`id\` and ${given(sent)}. Nothing else is sent outside.`,
      `- End with \`worked(${Object.keys(gives).length ? `{ ${Object.keys(gives).join(", ")} }` : ""})\`, \`refused("why")\` or \`noAnswer()\`. Say \`refused\` only when you are sure it didn't happen.`,
      "- If you throw, or take too long, it counts as no answer.",
      ifUnsure === "look"
        ? "- `look` finds out what happened to an earlier try with the same `key`. It must never start the work again."
        : "- `send` is called again with the same `key` after a missing answer, so pass the key on.",
      "- Pass `signal` to fetch, and `traceparent` as a header, so the call stops in time and joins the trace.",
    ].join("\n"),
  ]
}
