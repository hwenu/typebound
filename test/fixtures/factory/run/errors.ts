import { error, person } from "typebound"

export const WroteIt = error("WroteIt", { worker: person })
export const NoFiles = error("NoFiles")
