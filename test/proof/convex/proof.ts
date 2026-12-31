import { anyApi, internalActionGeneric } from "convex/server"
import { exercise } from "../suite.ts"

/** Runs inside a real Convex backend, against its own real HTTP address. */
export const check = internalActionGeneric({
  args: {},
  async handler(ctx): Promise<string[]> {
    const looked = await ctx.runQuery(anyApi["factory"]!["look"]!, { name: "run.queue" })
    if (looked.error?.tag !== "NotSignedIn") throw new Error(`A stranger could look: ${JSON.stringify(looked)}`)
    const url = process.env["CONVEX_SITE_URL"] ?? ""
    return exercise({
      url,
      fetch: (input, init) => fetch(input, init),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    })
  },
})
