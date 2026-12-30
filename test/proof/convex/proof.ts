import { internalActionGeneric } from "convex/server"
import { exercise } from "../suite.ts"

/** Runs inside a real Convex backend, against its own real HTTP address. */
export const check = internalActionGeneric({
  args: {},
  async handler(): Promise<string[]> {
    const url = process.env["CONVEX_SITE_URL"] ?? ""
    return exercise({ url, fetch: (input, init) => fetch(input, init), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) })
  },
})
