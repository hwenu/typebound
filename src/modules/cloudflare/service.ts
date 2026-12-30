// Run a plan inside a Cloudflare Durable Object.
import type { App } from "#modules/language/service.js"
import { start } from "#modules/run/service.js"
import { laterTable } from "#modules/stores/service.js"
import { tablesFor } from "#modules/stores/sql.js"
import type { Store } from "#modules/stores/types.js"
import type { Durable, Settings, Storage } from "./types.js"

export type { Durable, Settings, Storage } from "./types.js"

/** If the object dies while it is busy, the alarm starts it again after this long. */
const heartbeat = 60_000

/** Bring a plan to life in one Durable Object. Its SQLite keeps the data, and its alarm does what is due. */
export function durable<const A extends App>(app: A, storage: Storage, settings: Settings<A>): Durable<A>
export function durable(app: App, storage: Storage, settings: Settings<App>): object {
  const { clock = Date.now } = settings
  const tables = tablesFor(app, (statement, ...values) => storage.sql.exec(statement, ...values).toArray())

  function next(): number | null {
    const [row] = storage.sql.exec(`select min(at) as at from "${laterTable}"`).toArray()
    return typeof row?.["at"] === "number" ? row["at"] : null
  }

  // The alarm is saved with the change that needs it, so neither can be there without the other.
  const store: Store = {
    transaction: (work) =>
      storage.transaction(async () => {
        const result = await work(tables)
        const [due, set] = [next(), await storage.getAlarm()]
        if (due !== null && (set === null || due < set)) await storage.setAlarm(due)
        return result
      }),
  }
  const live = start(app, { ...settings, store })

  async function alarm() {
    await storage.setAlarm(clock() + heartbeat)
    await live.tick()
    await storage.transaction(async () => {
      const due = next()
      await (due === null ? storage.deleteAlarm() : storage.setAlarm(due))
    })
  }

  return { ...live, alarm }
}
