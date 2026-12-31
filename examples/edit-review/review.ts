import {
  app,
  create,
  error,
  event,
  machine,
  operation,
  optional,
  record,
  role,
  text,
  thing,
  type Asking,
} from "typebound"

const agent = role("agent", { agent: true })
const owner = role("owner")
const workspace = role("workspace")
const Edit = record("edit", {
  file: text,
  source: text,
  before: optional(text),
  after: optional(text),
  preview: optional(text),
})
const StalePreview = error("StalePreview")
const AmbiguousEdit = error("AmbiguousEdit")

export const review = app({
  name: "review",
  things: {
    edit: thing(Edit, {
      states: machine({
        new: { open: "ready" },
        ready: { propose: "pending" },
        pending: { refresh: "pending", approve: "applied", decline: "declined" },
        applied: {},
        declined: {},
      }),
      operations: {
        open: create(Edit, {
          does: "Load one editable file from the workspace.",
          who: workspace,
          input: { file: text, source: text },
          sets: { file: "input", source: "input" },
          emits: event("FileOpened", Edit),
        }),
        propose: operation(Edit, {
          does: "Preview one exact replacement for the owner.",
          who: agent,
          input: { before: text, after: text },
          refuse: [AmbiguousEdit.when(ambiguous)],
          sets: { before: "input", after: "input", preview: "work" },
          shows: ["file", "before", "after"],
          emits: event("EditProposed", Edit),
        }),
        refresh: operation(Edit, {
          does: "Record a change made while the owner was reviewing.",
          who: workspace,
          input: { source: text },
          sets: { source: "input" },
          emits: event("SourceChanged", Edit),
        }),
        approve: operation(Edit, {
          does: "Apply the reviewed edit if the source still matches the preview.",
          who: owner,
          refuse: [StalePreview.when(stale)],
          sets: { source: "work" },
          shows: ["source"],
          emits: event("EditApplied", Edit),
        }),
        decline: operation(Edit, {
          does: "Close the proposal without editing the file.",
          who: owner,
          emits: event("EditDeclined", Edit),
        }),
      },
    }),
  },
})

function ambiguous({ edit, input }: Asking<typeof Edit, { before: string; after: string }>) {
  return (!input.before || input.before === input.after || edit.source.split(input.before).length !== 2) && {}
}

function stale({ edit }: Asking<typeof Edit>) {
  return edit.source !== edit.preview && {}
}
