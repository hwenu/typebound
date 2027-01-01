# Running it for real

[Starting](#starting) · [Databases](#databases) · [Convex](#convex) · [Cloudflare](#cloudflare) · [Who is asking](#who-is-asking) · [Agents](#agents) · [Telemetry](#telemetry) · [Changing the plan later](#changing-the-plan-later)

## Starting

`start` takes the plan, a database and the code for the gaps. If something is missing, TypeScript says so, and the app doesn't start.

```ts
// live.ts
import { start } from "typebound"
import { lines } from "typebound/signals"
import { sqlite } from "typebound/sqlite"
import { factory } from "./factory/app.ts"
import { cost, launch, spend } from "./factory/work.ts"
import { sandboxes } from "./sandboxes.ts"

export const live = start(factory, {
  store: sqlite(factory, "factory.db"),
  work: { task: { spend }, run: { cost, launch: launch(sandboxes) } },
  telemetry: [lines()],
})

/** Make outside calls and keep deadlines. Call `stop` before the process ends. */
export const stop = live.keepGoing()
```

```ts
// sandboxes.ts
/** Whatever starts your sandboxes goes here. */
export const sandboxes = {
  start: async (key: string) => ({ id: `box for ${key}` }),
  find: async () => null,
}
```

`keepGoing` looks for work that's due every second. You can run it in several processes at once: a call is only ever taken by one of them. If you'd rather do it from a cron job, call `live.tick()`.

### On a Node server

`http(live, { who })` takes a `Request` and gives back a `Response`. Most frameworks take that as it is. For plain Node, `listener` puts it on a server:

```ts
// server.ts
import { createServer } from "node:http"
import { http } from "typebound/http"
import { listener } from "typebound/node"
import { live } from "./live.ts"
import { personFor } from "./sign-in.ts"

const handle = http(live, { who: (request) => personFor(request.headers.get("authorization")) })

createServer(listener(handle)).listen(3000, () => console.log("Ready on http://localhost:3000"))
```

Every operation is a `POST` to `/run/approve`, with a body of `{ id, input, could }`. The request id goes in the `idempotency-key` header. Anything that isn't a `POST` is refused, and so is a request over 1 MB. Change that with `http(live, { who, maxBytes })`. `mcp` takes it too.

## Databases

| Store | Good for |
|---|---|
| `memory()` | Tests, trying things out |
| `sqlite(app, path)` | One server. It's built into Node, so there's nothing to install |
| `indexeddb(app, name)` | In the browser. One strict write commit per transaction, serialized across tabs with Web Locks when available |
| Convex | See [below](#convex) |
| Cloudflare | One Durable Object, or one for each board, team or customer. See [below](#cloudflare) |

SQLite gets a real table for each thing, with a column for each field, so you can open the file and look. Several processes can share one file.

`indexeddb(app, name)` keeps one object store per thing plus history and background work in the browser's IndexedDB. It runs your work against a snapshot, then flushes every write in one `readwrite` transaction with `{ durability: "strict" }`, avoiding IndexedDB auto-commit across async steps. When `navigator.locks` is available, concurrent tabs share an exclusive lock so two tabs cannot both win the same `replay: "refuse"` claim. Pass `{ idb, durability }` to supply a custom `IDBFactory` or override durability.

To use another database, write a `Store`: a `transaction` that gives your code `get`, `find`, `put` and `remove`. [`memory.ts`](../src/modules/stores/memory.ts) is the shortest example. The transaction has to be *serializable*: two at the same time must behave as if one came after the other. If your database doesn't promise that, two people could both spend the last of a budget.

## Convex

Convex needs three files. The tables come from the plan:

```ts
// convex/schema.ts
import { defineSchema } from "convex/server"
import { tables } from "typebound/convex"
import { factory } from "../factory/app.ts"

export default defineSchema({ ...tables(factory) })
```

So do the functions. `at` is the name of the file they're in:

```ts
// convex/factory.ts
import { serve } from "typebound/convex"
import { lines } from "typebound/signals"
import { factory } from "../factory/app.ts"
import { cost, launch, spend } from "../factory/work.ts"
import { sandboxes } from "../sandboxes.ts"

const served = serve(factory, {
  at: "factory",
  work: { task: { spend }, run: { cost, launch: launch(sandboxes) } },
  telemetry: [lines()],
  who: async (ctx) => {
    const person = await ctx.auth.getUserIdentity()
    return person && { id: person.subject, roles: ["manager"] }
  },
})

export const { ask, look, askAs, due, expire, call, ended } = served.functions
export const live = served.live
```

From a client, `ask` does something and `look` reads. `look` is a Convex query, so it updates by itself:

```ts
// browser.ts
import { ConvexClient } from "convex/browser"
import { anyApi } from "convex/server"
import type { factory } from "./factory/app.ts"
import { connect } from "typebound/client"

const convex = new ConvexClient("https://your-app.convex.cloud")
convex.onUpdate(anyApi["factory"]!["look"]!, { name: "run.queue" }, (answer) => console.log(answer))

/** The typed SDK, over Convex's own connection. */
export const me = connect<typeof factory>((asked) => convex.mutation(anyApi["factory"]!["ask"]!, asked))
```

For the HTTP API and for agents, add `convex/http.ts`:

```ts
// convex/http.ts
import { httpActionGeneric, httpRouter } from "convex/server"
import { mcp } from "typebound/agents"
import { http } from "typebound/http"
import { personFor } from "../sign-in.ts"
import { live } from "./factory.ts"

const who = (request: Request) => personFor(request.headers.get("authorization"))

const router = httpRouter()
router.route({ path: "/mcp", method: "POST", handler: httpActionGeneric((ctx, request) => mcp(live(ctx), { who })(request)) })
router.route({ pathPrefix: "/", method: "POST", handler: httpActionGeneric((ctx, request) => http(live(ctx), { who })(request)) })
export default router
```

Outside calls and deadlines run on Convex's scheduler, so there's nothing to keep going.

An outside call may need Convex itself: another function, file storage, or a component such as Convex's agent. Write it as a function, and it gets the `ctx` of the action that makes the call:

```ts
// convex/launch.ts
import { makeFunctionReference, type GenericActionCtx, type GenericDataModel } from "convex/server"
import { noAnswer, worked, type Work } from "typebound"
import type { launch as plan } from "../factory/app.ts"

const start = makeFunctionReference<"mutation", { key: string }, string>("sandboxes:start")
const find = makeFunctionReference<"query", { key: string }, string | null>("sandboxes:find")

export const launch = (ctx: GenericActionCtx<GenericDataModel>): Work<typeof plan> => ({
  send: async ({ key }) => worked({ sandbox: await ctx.runMutation(start, { key }) }),
  look: async ({ key }) => {
    const sandbox = await ctx.runQuery(find, { key })
    return sandbox ? worked({ sandbox }) : noAnswer()
  },
})
```

Then pass it as `launch` in `convex/factory.ts`. `ctx.runMutation` can lose its answer like any other call, so keep using `key` to ignore a repeat.

Two things to know:

- **Telemetry on Convex should print.** A Convex mutation can't use the network, so `lines()` works and `otlp()` doesn't. Send the logs on with a Convex log stream.
- **Your own functions can read these tables.** Don't write to them. Changes that go round the plan have no rules, no history and no telemetry.

## Cloudflare

A Durable Object has its own SQLite database, runs in one place at a time and sleeps when nobody needs it. `durable` runs the whole plan inside one:

```ts
// cloudflare/worker.ts
import { DurableObject } from "cloudflare:workers"
import { durable } from "typebound/cloudflare"
import { http } from "typebound/http"
import { lines } from "typebound/signals"
import { factory } from "../factory/app.ts"
import { cost, launch, spend } from "../factory/work.ts"
import { sandboxes } from "../sandboxes.ts"
import { personFor } from "../sign-in.ts"

type Env = { readonly FACTORY: DurableObjectNamespace<Factory> }

export class Factory extends DurableObject<Env> {
  readonly live = durable(factory, this.ctx.storage, {
    work: { task: { spend }, run: { cost, launch: launch(sandboxes) } },
    telemetry: [lines()],
  })

  override alarm() {
    return this.live.alarm()
  }

  override fetch(request: Request) {
    return http(this.live, { who: ({ headers }) => personFor(headers.get("authorization")) })(request)
  }
}

export default {
  fetch: (request, env) => env.FACTORY.get(env.FACTORY.idFromName("everyone")).fetch(request),
} satisfies ExportedHandler<Env>
```

The class has to be one with SQLite, so list it under `new_sqlite_classes` in your Wrangler migrations.

There's nothing to keep going. The object's alarm does outside calls and deadlines, and it's saved together with the change that needs it. If the object stops half way, the alarm starts it again.

Three things to know:

- **Don't leave out `alarm()`.** Without it, nothing outside ever gets called and no deadline fires.
- **One object does one outside call at a time.** If calls are slow, such as a model thinking, give each board or customer its own object. An alarm may run for 15 minutes, so keep `within` shorter than that.
- **Your own code can use the same storage.** Put its writes in `ctx.storage.transaction`. A write outside one can be undone by somebody else's transaction.

D1 can't be the database. It takes a list of writes to run together, but the engine has to read, decide and write as one step.

## Who is asking

You decide who somebody is. Typebound decides what they may do. `who` gives back a person, or `null` for a stranger:

```ts
// sign-in.ts
import type { Actor } from "typebound"

const people: Record<string, Actor> = {
  "Bearer ada-key": { id: "ada", roles: ["manager"], scope: "acme" },
  "Bearer pi-key": { id: "pi", roles: ["worker"], scope: "acme" },
}

export const personFor = (key: string | null): Actor | null => people[key ?? ""] ?? null
```

`scope` is the company or workspace they're in. Things made in one scope don't exist in another, in reads, in operations or in what events set off. Leave it out if there's only one.

Work the roles out on the server, from a session or a key. Never take them from the request.

If `who` throws, nobody gets in, and `onBroken` hears about it.

## Agents

`mcp(live, { who })` is an MCP server. Give each agent its own key, and `who` turns that key into a role.

- It only lists the operations that role may use, and only for roles with `{ agent: true }`.
- It checks the role again on every call. If an agent tries something it wasn't given, that's in your telemetry.
- A refusal comes back as the tool's result, with the error's name and details, so the agent can do something about it.

Without MCP, `tools(app, actor)` gives you the same list for any model provider, and `useTool(live, actor, name, input)` runs one.

## Telemetry

Give `start` as many places to send signals as you like:

```ts
// telemetry.ts
import { lines, metrics, otlp } from "typebound/signals"

const headers = { authorization: process.env.OTLP_KEY ?? "" }
export const numbers = metrics()
export const collector = otlp({ url: "http://localhost:4318", service: "factory", headers, onLost: console.error })
export const telemetry = [lines(), numbers, collector]
```

- `lines()` prints one line of JSON for each attempt.
- `metrics()` keeps running totals. `numbers.read()` gives them to you.
- `otlp()` sends traces, wide events and metrics to any OpenTelemetry collector, every five seconds. Call `collector.flush()` before the process ends.
- `collect()` keeps everything, for tests.

A place of your own is an object with an `event` function, a `span` function, or both.

**What to set an alarm on:** anything in the `bug` group, and outside calls that end as `noAnswer` more than they used to. Never on the `business` group. That's the app doing its job.

**For model calls,** put `logged(integer)` on the tokens and the cost in the call's `gives`. They land in the wide event, and `metrics()` adds them up.

## Changing the plan later

- **A new optional field** is fine at any time. Old things have it empty.
- **A new field that can't be empty,** or a state that's gone, may not fit what's already saved. SQLite refuses to start and tells you which rows. Convex refuses to deploy the tables. Fix the rows first.
- **A renamed field or state** is a new one, as far as the database knows.
- **A changed rule** counts from now on. Nothing is checked again.
- **Things in the middle of something** carry on under the new plan. If the plan no longer has that move, a deadline or outside call that was waiting for it does nothing.
