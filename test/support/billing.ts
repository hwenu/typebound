import { app, create, event, group, list, machine, optional, read, record, role, text, thing } from "typebound"

const clerk = role("clerk", { agent: true })
const notes = list(optional(text))
const line = group({ tags: list(text), notes: optional(notes) })
const Invoice = record("invoice", { notes, lines: optional(list(optional(line))) })

const draft = create(Invoice, {
  does: "Draft an invoice.",
  who: clerk,
  input: Invoice.fields,
  sets: { notes: "input", lines: "input" },
  emits: event("Drafted", Invoice),
})
const show = read(Invoice, { does: "Show the invoice.", who: clerk, shows: ["notes", "lines"] })
const invoice = thing(Invoice, {
  states: machine({ new: { draft: "open" }, open: {} }),
  operations: { draft },
  reads: { show },
})
export const billing = app({ name: "billing", things: { invoice } })
