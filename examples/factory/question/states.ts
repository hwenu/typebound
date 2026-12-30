import { machine } from "typebound"

export const states = machine({
  new: { ask: "open" },
  open: { reply: "answered" },
  answered: {},
})
