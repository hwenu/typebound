# Running it for real

[Starting](#starting) · [Databases](#databases) · [Convex](#convex) · [Who is asking](#who-is-asking) · [Agents](#agents) · [Telemetry](#telemetry) · [Changing the plan later](#changing-the-plan-later)

## Starting

`start` takes the plan, a database and the code for the gaps. If something is missing, TypeScript says so, and the app doesn't start.

```ts
// live.ts
import { start } from "typebound"
import { lines } from "typebound/signals"
import { sqlite } from "typebound/sqlite"
import { factory } from "./factory/factory.ts"
import { cost } from "./factory/run/work/cost.ts"
import { launch } from "./factory/run/work/launch.ts"
import { spend } from "./factory/task/work/spend.ts"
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

`http(live, { who })` takes a `Request` and gives back a `Response`. Most frameworks take that as it is. Plain Node needs a few lines:

```ts
// server.ts
import { createServer } from "node:http"
import { http } from "typebound/http"
import { live } from "./live.ts"
import { personFor } from "./sign-in.ts"

const handle = http(live, { who: (request) => personFor(request.headers.get("authorization")) })

createServer(async (incoming, outgoing) => {
  const chunks: Buffer[] = []
  for await (const chunk of incoming) chunks.push(chunk)
  const headers = Object.entries(incoming.headers).map(([name, value]): [string, string] => [name, String(value)])
  const request = new Request(`http://localhost${incoming.url}`, { method: "POST", headers, body: Buffer.concat(chunks) })
  const response = await handle(request)
  outgoing.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text())
}).listen(3000)
```

Every operation is a `POST` to `/run/approve`, with a body of `{ id, input, could }`. The request id goes in the `idempotency-key` header.

## Databases

| Store | Good for |
|---|---|
| `memory()` | Tests, trying things out |
| `sqlite(app, path)` | One server. It's built into Node, so there's nothing to install |
| Convex | See below |

SQLite gets a real table for each thing, with a column for each field, so you can open the file and look. Several processes can share one file.

To use another database, write a `Store`: a `transaction` that gives your code `get`, `find`, `put` and `remove`. [`memory.ts`](../src/stores/memory.ts) is the shortest example. The transaction has to be *serializable*: two at the same time must behave as if one came after the other. If your database doesn't promise that, two people could both spend the last of a budget.

## Convex

Convex needs three files. The tables come from the plan:

```ts
// convex/schema.ts
import { defineSchema } from "convex/server"
import { tables } from "typebound/convex"
import { factory } from "../factory/factory.ts"

export default defineSchema({ ...tables(factory) })
```

So do the functions. `at` is the name of the file they're in:

```ts
// convex/factory.ts
import { serve } from "typebound/convex"
import { lines } from "typebound/signals"
import { factory } from "../factory/factory.ts"
import { cost } from "../factory/run/work/cost.ts"
import { launch } from "../factory/run/work/launch.ts"
import { spend } from "../factory/task/work/spend.ts"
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
import type { factory } from "./factory/factory.ts"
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

Two things to know:

- **Telemetry on Convex should print.** A Convex mutation can't use the network, so `lines()` works and `otlp()` doesn't. Send the logs on with a Convex log stream.
- **Your own functions can read these tables.** Don't write to them. Changes that go round the plan have no rules, no history and no telemetry.

## Who is asking

You decide who somebody is. Typebound decides what they may do. `who` gives back a person, or `null` for a stranger:

```ts
// sign-in.ts
import type { Actor } from "typebound"

const people: Record<string, Actor> = {
  "Bearer ada's key": { id: "ada", roles: ["manager"], scope: "acme" },
  "Bearer pi's key": { id: "pi", roles: ["worker"], scope: "acme" },
}

export const personFor = (key: string | null): Actor | null => people[key ?? ""] ?? null
```

`scope` is the company or workspace they're in. Things made in one scope don't exist in another, in reads, in operations or in what events set off. Leave it out if there's only one.

Work the roles out on the server, from a session or a key. Never take them from the request.

If `who` throws, nobody gets in, and `onBroken` hears about it.

## Agents

`mcp(live, { who })` is an MCP server. Give each agent its own key, and `who` turns that key into a role.

- It only lists the operations that role may use, and only for roles with `{ agent: true }`.
- It checks the role again on every call.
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
