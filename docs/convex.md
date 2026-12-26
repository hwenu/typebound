# Mount a Typebound operation in Convex

Start with an existing Convex TypeScript project and the [packed library](../README.md#quick-start). Install Convex 1.52 or later in the 1.x series. The [adapter](reference.md#operations) accepts the same declarations as the core.

## Quick start

Save this as `convex/desk.ts`. The mutation tests whether a label is acceptable. It needs no tables. Replace the public access rule when you connect a real collection.

```ts
import { mutationGeneric, queryGeneric } from "convex/server"
import { v } from "convex/values"
import { fields } from "typebound"
import { args, bind, operations } from "typebound/convex"

const { action, view, compose } = operations
const input = args({ label: v.string() })
const checkLabel = action({
  name: "desk.check",
  needs: "anyone",
  input,
  reads: (_, { input }) => input.label.trim().length,
  refuse: [["empty", ({ facts }) => facts === 0]],
  effects: [],
  change: () => [],
  receipt: fields({}),
})
const length = view({
  name: "desk.length",
  needs: "anyone",
  input,
  show: (_, { input }) => input.label.trim().length,
})
const app = compose({
  modules: [{ name: "desk", actions: [checkLabel], views: [length] }],
  ports: { who: () => null, now: () => Date.now() },
})
const kit = bind(app)
export const check = mutationGeneric(kit.action(checkLabel))
export const size = queryGeneric(kit.view(length))
```

Start your local Convex deployment. Run the mutation and query in another terminal.

```sh
npx convex run desk:check '{"input":{"label":"  "}}'
npx convex run desk:size '{"input":{"label":"Rivers"}}'
```

The first returns a refusal with reason `empty`. The second returns 6.

## Use a component mutation

Create a [mutation step](reference.md#mutationstep) with a name and the generated reference. The compiler infers both its argument and its return type. This complete helper accepts an internal reference, so you can pass it your own generated function.

```ts
import type { FunctionReference } from "convex/server"
import { fields, save } from "typebound"
import { args, mutationStep, operations } from "typebound/convex"
import { v } from "convex/values"

type Insert = FunctionReference<"mutation", "internal", { label: string }, { id: string }>

export function catalogue(insert: Insert) {
  const create = mutationStep("labels.insert", insert)
  return operations.action({
    name: "labels.create",
    needs: "yourself",
    input: args({ label: v.string() }),
    reads: (_, { input }) => input.label.trim(),
    refuse: [["empty", ({ facts }) => facts.length === 0]],
    effects: [create],
    change: ({ facts }) => [save(create({ label: facts }))],
    receipt: fields({ id: "string" }),
  })
}
```

Install the returned [action](../README.md#2-declare-the-checkout) in your module. Wire the [identity and history ports](host.md#add-history) before using it. Pass the bound definition to a mutation builder. Keep exceptions uncaught through the enclosing mutation. Convex can then roll back the component writes, queued jobs and receipt together.

## Retry safely

When you configure [history](host.md#add-history), both public and internal mutations require a top-level string `request` alongside `input`. Use a fresh ID per intent and reuse it when a reply is lost. The generated Convex validator and TypeScript call signature enforce the same rule. Without history, leave out `request`. Views never take a request ID.

## Carry a tenant ID

Pass a second argument to [`bind`](reference.md#bind) with extra Convex argument validators and a function selecting the scope. The function must return a string or undefined. The fields `input` and `request` are reserved. Treat a caller-supplied tenant ID as a requested scope. Check membership in the [policy](../README.md#decide-who-can-act).

## Keep internal operations internal

Use `kit.system(op)` with an internal mutation builder. Typebound checks the operation's entry point and denies a call if the identity port reports a user. Convex decides whether that entry point is public. Never export a system handler through a public mutation builder.

## Durable operations

Mount the component in `convex/convex.config.ts`. Pick a stable name. Renaming an existing mount changes which data the app uses.

```ts
import { defineApp } from "convex/server"
import durable from "typebound/convex/durable/convex.config"

const app = defineApp()
app.use(durable, { name: "ledger" })
export default app
```

Run Convex codegen. The [working print desk](https://github.com/hwenu/typebound/tree/v0.3.0/test/proof) contains a complete application. It uses a controlled clock and separate commands for failure injection. For an application with one clock and one set of operations, wire the following pieces together.

1. In your host, call `reported(components.ledger)` once and include its `set` alongside your modules. Put `history(components.ledger)` and `errands(components.ledger, internal.worker.deliver)` in the `history` and `enqueue` ports. Pass the same host clock to operations and workers.
2. Build the registry with `carriersFor(app.modules, handlers)` as in the [memory tutorial](durable.md#try-it-locally). Supply that registry, the component, clock, `report: internal.worker.report` and `again: internal.worker.deliver` as a [Carrying](reference.md#carrying) value. Annotate the references with `Carrying["again"]` and `Carrying["report"]` to break inference cycles with codegen.
3. In `convex/worker.ts`, register the report through `internalMutation(bind(app).system(reporter.report))`. Register two internal actions. The `deliver` handler accepts a string `id` and awaits `carry(ctx, deps, id)`. The recovery action awaits `sweep(ctx, deps)`. Run recovery regularly using a Convex cron so jobs survive a worker crash. The sweep pages through due jobs. Each worker must claim a lease before dispatch.
4. Give clients only the public operations. Use the provider's idempotency facility with the stable delivery ID. Monitor failed workers and expired jobs. Review [recovery](durable.md#recovery) before changing a job schema.

The component writes receipts and queued work in the same mutation as business writes. The stored names `company` and `gave` represent a scope and a receipt. The adapter translates them. Keep these fields, the component name, operation names and pending jobs compatible during upgrades. When using custom timing, the row stores its policy. Rollbacks must support that optional field.

## Trace a worker and test a restart

Attach one [observer](host.md#observe-without-changing-an-answer) to `operations.compose` and the worker's `Carrying` configuration. Build the carriers from `app.modules` so their records identify the same manifest revision. An internal report is another system invocation. Correlate the enqueue and worker using their job alias. A scheduled wake-up may find an already claimed job.

In a clone, run `npm ci`, `npm test` and `npm run test:proof`. The proof installs a fresh archive in a disposable project, extracts the guide's definitions, mounts the component, runs code generation and calls the generated functions. It stops the local backend with unfinished work, restarts it and sweeps the remaining jobs. It requires no personal deployment. Use the deployment's authoritative data to check the result even if a worker died before it could emit a record.
