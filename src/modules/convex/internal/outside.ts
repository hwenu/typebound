import type { GenericActionCtx, GenericDataModel } from "convex/server"
import type { App } from "#modules/language/service.js"
import { gaps } from "#modules/plan/gaps.js"
import type { HandWritten } from "#modules/run/perform.js"

type Context = GenericActionCtx<GenericDataModel>

/**
 * An outside call can be written as a function of Convex's `ctx`. Give it the one from the action that is
 * making the call. It only runs once the call is made, so if it breaks, that counts as no answer.
 */
export function outsideOn(app: App, work: HandWritten): (ctx?: Context) => HandWritten {
  const waiting = gaps(app).filter(({ kind, thing, part }) => {
    return kind === "outside" && typeof work[thing]?.[part] === "function"
  })

  return (ctx) => {
    const ready: Record<string, HandWritten[string]> = { ...work }
    for (const { thing, part, functions } of waiting) {
      const written = work[thing]?.[part]
      const made = (one: string) => (call: unknown) => {
        if (typeof written !== "function") throw new TypeError(`${thing}.${part} has no code`)
        const adapter: unknown = Reflect.apply(written, undefined, [ctx])
        return Reflect.apply(Reflect.get(Object(adapter), one), adapter, [call])
      }
      ready[thing] = { ...ready[thing], [part]: Object.fromEntries(functions.map((one) => [one, made(one)])) }
    }
    return ready
  }
}
