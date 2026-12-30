import { machine } from "typebound"

export const states = machine({
  new: { plan: "open" },
  open: { spend: "open", finish: "done", cancel: "cancelled" },
  done: {},
  cancelled: {},
})
