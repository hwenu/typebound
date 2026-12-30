import { DurableObject } from "cloudflare:workers"
import { noAnswer, refused, worked, type Actor, type Work } from "typebound"
import { mcp } from "typebound/agents"
import { durable } from "typebound/cloudflare"
import { http } from "typebound/http"
import type { launch as plan } from "./factory/app.ts"
import { cost, spend } from "./factory/work.ts"
import { quick } from "./plan.ts"

type Env = { readonly FACTORY: DurableObjectNamespace<Factory> }

/** Workers with telling names, so the outside world can go wrong on purpose. */
const launch: Work<typeof plan> = {
  async send({ sends }) {
    if (sends.worker === "full") return refused("No sandbox is free")
    return sends.worker === "quiet" ? noAnswer() : worked({ sandbox: "sent" })
  },
  look: async () => worked({ sandbox: "found" }),
}

const keys: Record<string, Actor> = {
  ada: { id: "ada", roles: ["manager"] },
  bo: { id: "bo", roles: ["reviewer"] },
}
function who(request: Request): Actor | null {
  const key = request.headers.get("authorization")?.replace("Bearer ", "") ?? ""
  if (!key) return null
  return keys[key] ?? { id: key, roles: ["worker"] }
}

export class Factory extends DurableObject<Env> {
  readonly live = durable(quick, this.ctx.storage, { work: { task: { spend }, run: { cost, launch } } })

  override alarm() {
    return this.live.alarm()
  }

  override async fetch(request: Request) {
    const { pathname } = new URL(request.url)
    if (pathname === "/alarm") return Response.json(await this.ctx.storage.getAlarm())
    if (pathname === "/neighbour") return Response.json(await this.neighbour())
    if (pathname === "/undo") return Response.json(await this.undo())
    return (pathname === "/mcp" ? mcp : http)(this.live, { who })(request)
  }

  /** Something else in this object keeps failing its own transactions. Nothing Typebound saved may go with them. */
  async neighbour() {
    const { sql } = this.ctx.storage
    sql.exec("create table if not exists notes (text text)")
    const fails = Array.from({ length: 20 }, () =>
      this.ctx.storage
        .transaction(async () => {
          for (let count = 0; count < 20; count += 1) {
            sql.exec("insert into notes values ('x')")
            await null
          }
          throw new Error("stop")
        })
        .catch(() => null),
    )
    const ada = this.live.as({ id: "ada", roles: ["manager"] })
    const plans = Array.from({ length: 20 }, () => ada.task.plan({ title: "Beside it", budget: 1 }))
    const [planned] = await Promise.all([Promise.all(plans), Promise.all(fails)])
    const count = (query: string) => sql.exec(query).one()["many"]
    return {
      said: planned.filter(({ ok }) => ok).length,
      kept: count("select count(*) as many from task where title = 'Beside it'"),
      notes: count("select count(*) as many from notes"),
    }
  }

  /** Break a save after it wrote something, and see what is left of it. */
  async undo() {
    const { store } = this.live.engine
    const broken = await store
      .transaction(async (tx) => {
        await tx.put("typeboundHistory", { id: "broken", scope: "" })
        throw new Error("stop")
      })
      .catch(String)
    return [broken, await store.transaction((tx) => tx.get("typeboundHistory", "broken"))]
  }
}

export default {
  fetch: (request, env) => env.FACTORY.get(env.FACTORY.idFromName("one")).fetch(request),
} satisfies ExportedHandler<Env>
