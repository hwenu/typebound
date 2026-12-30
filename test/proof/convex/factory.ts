import { makeFunctionReference, type GenericActionCtx, type GenericDataModel } from "convex/server"
import { noAnswer, refused, worked, type Work } from "typebound"
import { serve } from "typebound/convex"
import { lines } from "typebound/signals"
import type { launch as plan } from "../factory/app.ts"
import { cost, spend } from "../factory/work.ts"
import { quick } from "../plan.ts"

const box = makeFunctionReference<"mutation", { worker: string }, string>("sandboxes:start")

/** Workers with telling names, so the outside world can go wrong on purpose. */
const launch = (ctx: GenericActionCtx<GenericDataModel>): Work<typeof plan> => ({
  async send({ sends }) {
    if (sends.worker === "full") return refused("No sandbox is free")
    if (sends.worker === "quiet") return noAnswer()
    return worked({ sandbox: await ctx.runMutation(box, { worker: sends.worker }) })
  },
  look: async () => worked({ sandbox: "found" }),
})

const served = serve(quick, {
  at: "factory",
  work: { task: { spend }, run: { cost, launch } },
  telemetry: [lines()],
  who: async (ctx) => {
    const person = await ctx.auth.getUserIdentity()
    return person && { id: person.subject, roles: ["manager"] }
  },
})
export const { ask, look, askAs, due, expire, call, ended } = served.functions
export const live = served.live
