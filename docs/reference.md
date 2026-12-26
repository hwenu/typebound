# Typebound reference

The [tutorial](../README.md#learn) shows the complete interaction. All exports below come from the package root until the Convex section. The TypeScript declarations in the package are the full signatures.

## typebound

`typebound<Reader, Writer extends Reader = Reader>()` returns the following builders. [Create a module](../README.md#4-assemble-the-app-and-try-both-outcomes) from their results. A declaration never runs an operation.

| Builder | Parameters and result |
| --- | --- |
| `write(name, perform)` | A named step factory. Calling it with one argument prepares a write. Its callback receives the transaction and argument at execution. |
| `action(spec)` | A named operation. Required fields are `input`, `needs`, `reads`, `refuse`, `effects`, `change` and `receipt`. Optional fields are `scope`, `result` and `file`. |
| `view(spec)` | A named read with `input`, `needs`, `show` and optional `scope` and `may`. |
| `guard(event, reason, blocks)` | An ordered veto. The predicate receives the reader, then the event payload, actor and time together. True blocks the operation. |
| `when(event, spec)` | A transaction reaction with `effects` and `change`. The callback receives the payload, actor, time and receipt. No nested events. |
| `compose(config)` | Installs `modules`, `ports`, optional `permissions` and optional [test settings](host.md#test-one-rule-in-isolation). Rejects duplicate names, missing policy or queues, unknown permissions and unmatched rules. |

Modules have a unique name and optional lists of actions, views, guards and reactions. Composition returns a host with `run(action, tx, call)`, `system(action, tx, call)`, `look(view, db, call)` and `describe()`. The call has an input and optional scope. Mutation calls require a request ID when history is configured and exclude it otherwise. The host exposes a frozen `modules` snapshot and a boolean `tracksRequests`. Each installed list retains its declaration order and operation types. For literal declarations the compiler checks duplicate names, missing permissions, listeners with no emitter and required policy and queue ports. Composition checks the actual token identities and dynamically built lists at runtime. A view returns its value or null. Actions return an [Answer](#answer). A missing operation or incorrectly bound system action throws [TypeboundError](#typebounderror).

The [execution order](host.md#inspect-a-run) explains the callback arguments. In an action, `reads(db, { input, actor, now })` produces `facts`. A refusal tuple holds a reason, a predicate returning a boolean or an object with `about`, and an optional count callback. Both the checks and the change function receive the original input, actor, timestamp and facts. The change function produces an ordered list of steps.

## fields

`fields(shape)` returns a [schema](#schema) for [flat objects](../README.md#1-describe-what-the-two-desks-share). Each required key specifies string, boolean, number or bigint. Missing or additional keys and mismatched values throw a schema error. Use a custom schema for nested or optional values.

## Schema

`Schema<T>` is any object with `parse(raw: unknown): T` where T is a record. It validates [data at a boundary](../README.md#1-describe-what-the-two-desks-share). A custom parser must validate its input, reject malformed data and return the type it advertises. Include a readonly list of field names in `keys` if a custom schema needs to project a view row for a policy hint. Without that list it receives the whole row merged with the view input.

## permission

`permission(name)` returns an immutable policy token. Use the same object in the [permission list](../README.md#decide-who-can-act) and in `needs`. The structural gates `anyone`, `yourself`, `membership` and `system` are reserved. A named permission that uses one of those names fails at declaration. Membership delegates to the policy. The system gate requires an internal entry point without a signed-in user. The host is responsible for keeping that entry point private.

## event

`event(name, schema)` returns a typed token with `emit(payload)`. Emitting validates the payload and prepares an event. [Guards and reactions](../README.md#3-add-a-second-module) share this exact token. An event is local to the transaction.

## job

`job(name, schema)` returns a token with `enqueue(payload)`. Preparing a job validates its data. The [queue port](host.md#schedule-work) receives the job during the [operation](../README.md#2-declare-the-checkout).

## save

`save(writeCall)` marks the one write whose record becomes the [receipt](../README.md#retry-a-request). Two saved writes fail preflight. Without a saved write the receipt parser receives an empty object. The output record must leave `kind` to Typebound.

## machine

`machine({ name, initial, states })` builds a frozen [transition graph](../README.md#keep-state-transitions-explicit). Each state maps to an array of allowed successors. Duplicate edges, unknown targets and unreachable states throw. `transition(from, to)` returns a kind of allowed or illegal alongside both states.

## Actor

`Actor` carries a person ID, enclosing scope and readonly grants. [Public and self-only](../README.md#decide-who-can-act) operations use an empty scope. An anonymous caller has an empty person ID.

## Ports

`Ports<Reader, Writer>` requires `who(db)` and `now(db)`. Optional functions are `may(db, question)`, `grants(db, actor)`, `enqueue(tx, job, linked?)`, and the three [history methods](host.md#add-history). Each may be asynchronous. A [policy](../README.md#decide-who-can-act) receives person, scope, permission name as `needs`, input and optional resource as `on`. Return a kind of yes or a kind of no with an `ask` list and optional `needs` and `about`.

A two-argument queue remains valid. When wrapping a [Durable queue](durable.md#try-it-locally), forward the optional third argument so the adapter can report a job alias and the start of scheduling. A queue without this support leaves `job` null. Never pass the provider key, request ID or job payload as an alias.

## Entry

`Entry` records scope, time (`at`), action name, terms and either a successful receipt or a counted refusal. The [retry protocol](../README.md#retry-a-request) supplies the person and request as the lookup key.

## Answer

`Answer<Output, Reasons>` is the operation result. A done or already answer includes the output fields. [Other outcomes](../README.md#handle-errors) cover refusal, denial, signed-out and mismatched terms.

## Reasons

`Reasons<typeof action>` gives the action's own refusal names. Add `typeof app.modules` as a second type argument to include [guard refusals](../README.md#3-add-a-second-module). The inferred return type of a run includes both.

## TypeboundError

`new TypeboundError(code, message)` is the library's [exception](../README.md#handle-errors). The stable codes are `schema`, `composition`, `plan`, `receipt`, `request` and `transition`. Custom parsers, storage and application callbacks can throw their own errors.

# Convex adapter

Import these exports from `typebound/convex`. See the [Convex quick start](convex.md#quick-start).

## operations

The result of [typebound](#typebound) configured with Convex read and write contexts. Use the same [operation declarations](../README.md#2-declare-the-checkout).

## args

`args(fields, custom?)` returns a schema carrying a Convex object validator. Supports string, boolean, float64, int64, bytes, null, literal and their optional variants. Supply a matching custom schema for other fields. See [Convex input](../README.md#use-convex).

## mutationStep

`mutationStep(name, ref)` turns a generated mutation reference into a [write](../README.md#2-declare-the-checkout). It preserves the arguments and return type of that reference.

## bind

`bind(app, context?)` produces definitions for [Convex](../README.md#use-convex) via `action`, `view` and `system`. Each definition has argument validators and a handler. The optional [context](convex.md#carry-a-tenant-id) sets extra arguments and a scope function. The returned object also exposes `describe`.

## ViewCtx

`ViewCtx` exposes Convex authentication and query execution to a [view](../README.md#read-without-writing).

## ActionCtx

`ActionCtx` adds mutation execution and scheduling to the read context for [writes](../README.md#2-declare-the-checkout).

## ActionReasons

`ActionReasons<typeof definition>` extracts [declared refusal names](../README.md#handle-errors) from a bound mutation definition.

# Durable

Import the following from `typebound/durable`. Time values are integer milliseconds.

## carrier

`carrier(job, handler)` connects a [job declaration](../README.md#1-describe-what-the-two-desks-share) to a provider. The handler receives the host context and `{ id, payload, attempt }`. Return `done` or `retry`, synchronously or asynchronously. The original schema validates the payload before dispatch.

## Carrier

`Carrier<Context, Name>` is a frozen handler with a declaration key, literal name and validated delivery method. See [delivery](../README.md#make-retries-durable).

## carriersFor

`carriersFor(app.modules, handlers)` checks every action and reaction job during [assembly](../README.md#4-assemble-the-app-and-try-both-outcomes). Each job needs exactly one matching handler. Extra handlers are allowed for old queued versions. Duplicate names and mismatched declarations raise composition errors.

## Carriers

`Carriers<Context>` is a registry. An adapter calls `deliver(ctx, kind, { id, attempt, payload })` with stored data. A missing handler or invalid outcome raises a [typed error](../README.md#handle-errors).

## hashTerms

`hashTerms(scope, operation, input)` returns a promise for a stable request fingerprint. Keys are sorted. Optional record fields with undefined values are omitted. Inputs can contain records, arrays, strings, booleans, finite numbers, bigints, bytes and null. Keep this format stable across [retries](../README.md#retry-a-request). Use a host-specific terms method when your data requires a different representation.

## retryPolicy

`retryPolicy(overrides?)` returns frozen, validated timing for a [delivery](../README.md#make-retries-durable). Only positive safe integers are accepted. The initial delay cannot exceed the maximum.

## RetryPolicy

The [delivery settings](../README.md#make-retries-durable) are `initialMs` (1000), `maxMs` (300000), `leaseMs` (60000) and `lifetimeMs` (86400000).

## MAX_BACKOFF_MS

Default cap on the exponential delay between [delivery attempts](../README.md#make-retries-durable).

## ERRAND_LIFE_MS

Default lifetime for starting new [delivery attempts](../README.md#make-retries-durable). Receipts have an independent lifetime.

## DeliveryState

Portable [job state](../README.md#make-retries-durable) contains `state`, `createdAt`, `at`, `tries` and an optional policy. For a waiting job, `at` is the next eligible time. For a sending job it is the lease deadline.

## claimDelivery

`claimDelivery(row, now, force?)` returns a lease patch, an expiry decision or null. Atomically apply the decision when implementing a [store](../README.md#make-retries-durable). Force can wake a waiting job early in tests. It never overrides an active lease.

## finishDelivery

`finishDelivery(row, attempt, sent, now)` returns a delivery result or null for an inactive attempt. Check and apply in one transaction. Clear the payload on both terminal [transitions](../README.md#make-retries-durable).

## DeliveryResult

A [delivery](../README.md#make-retries-durable) is `waiting` with a positive `waitMs`, or `sent` or `gaveUp` with a null delay.

# Transactional reference

Import these from `typebound/testing`.

## memory

`memory(initial, policy?)` creates a [test store](../README.md#make-retries-durable). Spread `ports` into the host. Execute writes inside `transaction(fn)`. A rejected callback discards all changes. The store serializes callbacks and requires structured-cloneable data. Keep transactions independent and avoid nesting. Use `snapshot()` to inspect detached data, receipts and jobs. Control time with `claim(id, now, force?)`, `end(id, attempt, sent, now)` and `carry(id, now, handlers)`. The reference supplies undefined as the handler context.

## MemoryTx

`MemoryTx<State>` exposes only the transaction's application data via `tx.data`. The [store](../README.md#make-retries-durable) rejects calls through expired handles.

# Convex persistence

Import the following from `typebound/convex/durable` except where indicated. See the [installation steps](convex.md#durable-operations).

## default

The default export of `typebound/convex/durable/convex.config` defines the [Convex component](../README.md#use-convex). Mount once with a stable name.

## ComponentApi

[Convex codegen](../README.md#use-convex) reads this type via `typebound/convex/durable/_generated/component.js`. It derives the component references from the actual functions.

## DurableComponent

The mounted [component](../README.md#use-convex) contains internal history and job references. The `open` diagnostic query samples at most 100 rows per unfinished state. Recovery uses cursor pagination. The history list contains completed operations and is intended for bounded diagnostics.

## history

`history(component)` supplies request comparison, lookup and persistence for [retries](../README.md#retry-a-request). Counted refusals participate in deduplication.

## errands

`errands(component, worker, policy?)` supplies the enqueue port for [Convex](../README.md#use-convex). It schedules the first delivery from the committing mutation.

## reported

`reported(component)` provides a module named `set` in the returned object and the system-only `report` operation. Install the module and bind the operation to an internal [mutation](../README.md#use-convex). Unknown or superseded attempts are refused.

## CarryCtx

A carrier can use the [Convex action](../README.md#use-convex) methods `runQuery`, `runMutation` and `scheduler`.

## Carrying

A [worker](../README.md#use-convex) needs a mounted component, registered carriers, an injected clock, an internal report mutation and an internal action reference called `again`.

## carry

`carry(ctx, deps, id)` claims a job, dispatches it and reports the outcome. An early timer schedules a new wake-up. Uncaught failures leave the lease available for [recovery](../README.md#make-retries-durable) after its deadline. The optional fourth argument forces waiting work in tests.

## sweep

`sweep(ctx, deps)` schedules due jobs and abandoned leases. Register it as an internal action with a [Convex](../README.md#use-convex) cron.

## settle

`settle(ctx, deps)` is a test helper that tries unfinished jobs and briefly waits for concurrent workers. Keep it internal and away from [client calls](../README.md#use-convex).

# Convex test integration

Import these from `typebound/convex/durable/testing` in a test harness.

## schema

Register the [Convex](../README.md#use-convex) tables and indexes with the component test host.

## modules

Lazy loaders for the packaged [component](../README.md#use-convex) let tests register functions without checking out source.

## api

Typed references for exercising the component directly in [Convex tests](../README.md#use-convex).

## reportReasons

The exact refusal names of the [internal report](../README.md#use-convex) for tests that verify both checks fire.

# Types for downstream libraries

TypeScript may need these type-only names from `typebound` to emit declarations when you re-export an inferred operation. Let inference supply them in ordinary application code.

## Action

The input, result and transaction types of a [declared action](../README.md#2-declare-the-checkout).

## View

The typed input and read result of a [view](../README.md#read-without-writing).

## Listing

The metadata of a [view](../README.md#read-without-writing), including actions used for permission hints.

## Data

A string-keyed record of unknown values at a [schema boundary](../README.md#1-describe-what-the-two-desks-share).

## Public

The constraint on [operations](../README.md#2-declare-the-checkout) callable through the ordinary entry point. It excludes the system gate.

## Call

The parsed input, optional scope and request ID that make up an [invocation](../README.md#retry-a-request).

## Header

Metadata shared by [actions and views](../README.md#decide-who-can-act), including access requirements.

## Operation

An [action's metadata](../README.md#2-declare-the-checkout), including its effects and refusal names.

## Probe

Optional test hooks used to omit a rule or interrupt a write during [assembly tests](../README.md#4-assemble-the-app-and-try-both-outcomes).

## Awaitable

A direct return value or a promise of one, used by host [callbacks](../README.md#make-retries-durable).

## Key

The name, kind and unique identity of a [declaration](../README.md#1-describe-what-the-two-desks-share).

## Effect

A write, event or job allowed by an [operation](../README.md#2-declare-the-checkout).

## Event

A typed [event declaration](../README.md#3-add-a-second-module) shared by an emitter and its listeners.

## Message

A prepared [job or event](../README.md#1-describe-what-the-two-desks-share) with a validated payload and source token.

## Write

A named function that prepares a [transactional write](../README.md#2-declare-the-checkout).

## Guard

A [veto](../README.md#3-add-a-second-module) with a declared reason and the event it listens to.

## Reaction

The effects and handler of an [event listener](../README.md#3-add-a-second-module).

## Runtime

The execution context for an [installed module](../README.md#4-assemble-the-app-and-try-both-outcomes). Composition supplies the host ports, guards, reactions and optional probes.

# Inspection and observations

Import the runtime names from `typebound` and the recorder and reports from `typebound/testing`. All names here describe installed operations. The inventory can reveal internal system actions. Keep it on the host.

## Manifest

`app.describe({ format: "manifest" })` returns a frozen, JSON-safe inventory. Version 1 lists modules, permissions, operations, effects, guards and reactions. It includes whether history is enabled. Each action names its access gate, ordered rules, potential effects, receipt and result. A rule with `countable: true` can record a refusal. Whether it actually does depends on the returned steps. A view lists its optional action hints. Effects and hints are sorted sets of possibilities. The runner executes the steps returned by the application in their original order. Repeated hints appear once in the manifest. A listener's identity consists of its module, event and declaration index for this revision. [Inspect an app](../README.md#learn).

Field descriptions are arrays of `{ name, type, optional }` for flat schemas. `fields` supports string, boolean, number and bigint. Simple Convex arguments can also describe int64, bytes and null. Literal or custom parsers, computed results and arbitrary callbacks stay opaque. The revision identifies this declared structure. Matching revisions say nothing about code inside callbacks. The revision is a diagnostic label and has no security meaning.

## ShapeDescription

The [input](../README.md#2-declare-the-checkout), receipt or payload description from a manifest. It is either `"opaque"` or a readonly array of field names, scalar types and optional flags. Use the original parser for validation.

## Description

The options for [inspection](../README.md#learn). Pass `{ format: "manifest", carriers }` with a registry from `carriersFor` to include matching bound job names. Without a binding the list is `null`. Binding details do not change the declaration revision. `app.describe()` retains the original module summary.

## Observation

A readonly union describing one completion. Narrow `kind` first, then `outcome`. All records carry version 1, a per-sink sequence allocated at entry, an inventory revision when known, and optional duration and correlation handles. An unknown operation name is `null`. The record excludes raw identifiers, inputs, responses, exception messages and credentials. [Read a replay](../README.md#retry-a-request).

- `action` and `system` preserve answer kinds. Inspect `identity`, `policy`, `history`, `stage` and, on refusal, `reason`, `source` and `counted`. A counted replay is still `refused`. Steps aggregate attempts, completions, failures and matches by declaration. An event proposed before a guard can have zero completions. Each record retains up to 32 distinct step rows and 32 job links. `truncated` counts omitted items.
- `view` distinguishes `shown`, `missing`, `signedOut` and `denied`. The caller still receives the same value or `null`. Hints do not create separate view records.
- `delivery` records a claimed job, its attempt number, carrier decision, report, retry delay and outcome. `wake` means a worker ran without reaching the carrier. A lost lease can yield a stale report. An adapter-generated job alias links recorded attempts within a deployment. A queue without this support has a `null` link.
- All kinds can end in `threw`. Only a known `TypeboundError` code or `unknown` accompanies the failing stage. A terminal record describes handler execution. A later host rollback, internal retry or process kill can change durable state or leave a missing record.

| Field | How to read it |
| --- | --- |
| `identity` | `skipped` before identity resolution, `missing` when an identity is required, `anonymous` on a permitted anonymous call, `authenticated` for a presented principal, `system` for an internal call without a principal, or `error` if resolution throws. A presented principal on a system call produces `denied`. |
| `policy` | `allowed`, `denied` or `error` after checking the policy port. `skipped` covers structural gates, early exits and replays. A successful result can never carry a denial. |
| `history` | `disabled` without history, `unchecked` before lookup, `miss` after no match, `conflict` for changed terms, `replay` for a matching entry, or `stored` after writing the decision. |
| `source` | A refusal came from a `rule`, a `guard` or a `replay`. Check `counted` separately. A countable rule can return zero count steps. |
| `stage` | The last point reached. Entry and access use `entry`, `input`, `identity`, `request`, `history`, `policy` and `context`. Views add `show` and `hints`. Actions add `reads`, `rule`, `plan`, `guard`, `write`, `enqueue`, `schedule`, `receipt`, `file`, `reaction`, `record` and `result`. |
| Worker | A wake at `clock`, `claim`, `lookup` or `schedule` can be `early`, `skipped` or `gaveUp`. A delivery reaches `carrier`, `report` or `schedule`. The carrier answers `done` or `retry`. A report can be `done`, `already`, `stale` or `rejected`. Either step can be `failed`, and a carrier failure leaves the report `skipped`. |
| Delivery outcome | `waiting` carries the requested delay in `waitMs`. `sent` and `gaveUp` are terminal. `stale` means the attempt no longer owned its lease. `rejected` means the report did not confirm a compatible result. `threw` preserves the last known stage, including a scheduling failure after the report succeeded. |

## Stage

The union of operation stages in the [observation table](#observation). A [replayed action](../README.md#inspect-a-retry) can finish at `result` after loading fresh presentation data. Check `history` to recognize the replay.

## StepCounts

Each [action](../README.md#2-declare-the-checkout) step records a kind, a declared name and counts for `attempted`, `completed` and `failed`. A rule or guard adds `matched`. Guards and reactions include their module and index. Effects proposed by a reaction include its origin in `via`. Published steps are readonly.

## JobLink

A [queued job](../README.md#make-retries-durable) appears in `links` as `{ name, job }`. The name is the job declaration. The alias `job` is a string or null. Match it with a delivery observation in the same store.

## DiagnosticFailure

A [thrown failure](../README.md#handle-errors) appears as `{ outcome: "threw", error }`. The error field contains a [library code](#typebounderror) or `"unknown"`. The original exception propagates to the host.

## Observer

A function receiving one [Observation](#observation). Set `observe` on composition and separately on any independently running worker. Use a fast local sink. Do not rely on return values or export across the network inside a transaction. A throw or rejection is isolated. A synchronously blocking function can still block its JS thread. [Host setup](../README.md#4-assemble-the-app-and-try-both-outcomes).

## Diagnostics

`Diagnostics<Context>` groups the optional `observe`, `timer` and `correlate` settings. The timer supplies monotonic milliseconds separately from the business clock. A trusted host may supply `trace`, `intent` and `execution` as opaque 32-character lowercase hexadecimal handles via `correlate(context)`. Invalid values are omitted. Generate handles independently of personal data and credentials. Keep intent stable across legitimate retries and allocate a fresh execution handle per attempt. A sequence is local to a sink. [Retry identity](../README.md#retry-a-request).

## observerStats

`observerStats(observe)` snapshots attempts, failures, drops and pending responses for one [observer](../README.md#learn). Each sink accepts at most 16 outstanding asynchronous responses. Further records are dropped until capacity returns. Recorder capacity is separate.

## memoryObserver

`memoryObserver({ limit })` from `typebound/testing` retains the first `limit` records. The default is 1,024. Zero counts all records as drops. Invalid limits throw a request error. Pass `recorder.observe` to composition, call `snapshot()` for a detached snapshot or `reset()` to clear stored records and drops. [Try an in-memory host](../README.md#give-an-agent-one-tool).

## Snapshot

The readonly `{ records, dropped }` returned by `memoryObserver`. Mark a sampled collection with `sampled: true`. A reset does not mutate previous snapshots or rewind the observer's sequence. [In-memory example](../README.md#give-an-agent-one-tool).

## Attempt

Type-only name used in inferred declarations for a [bound operation](../README.md#4-assemble-the-app-and-try-both-outcomes). Let the runner manage it. Applications consume [Observation](#observation).

## coverage

`coverage(manifest, snapshot)` from `typebound/testing` returns `hit`, `total`, `operations`, `jobs`, `evidence`, `issues` and `revision`. Each row gives the invocation and failure counts and sorted names of the distinct behaviours hit or missing. [Run the example](../README.md#inspect-a-retry).

The denominator includes structurally possible answers, declared refusal codes, countable refusals, available replay paths, both guard branches, actions' effects, reactions, their effects and the delivery outcomes sent, waiting and gaveUp. The history flag and access gate determine whether an answer applies. A declared outcome can still be unreachable in a particular application. Explain it in the test plan. Failed invocations count as failures. A replay does not exercise the original effects. Job attempts and action attempts are separate rows.

`evidence: "complete"` means the supplied snapshot passed consistency checks. The hit count may still be below the total. Dropped, sampled, truncated, unknown or discontinuous records mark evidence incomplete. The report rejects conflicting outcomes and stages, failed steps on a success, applied effects on a veto, unpaired job links and steps attributed to the wrong listener. These checks detect inconsistent evidence. Only the host can establish the origin of a record. A different revision raises a schema error. Use a single recorder per comparison. Sequences cannot reveal missing records before the first item or after the last. Verify actual state, authorization changes, rollback and other multi-call stories independently.

## compare

`compare(previous, candidate)` from `typebound/testing` checks two version 1 [manifests](#manifest) in the given direction. It validates structure and revision, rejecting malformed data with a schema error. Run it in both directions before rolling back a deployment. The comparison is a prototype for structural review. It cannot detect behaviour changes hidden in callbacks or guarantee a safe database upgrade.

Save this [inspection example](../README.md#inspect-a-retry) as `catalogue.ts`. Run `node catalogue.ts` to list the access requirement and follow a business event into a second module. Then compare two declarations of the same pending job.

```ts
import { event, fields, job, permission, typebound } from "typebound"
import { compare } from "typebound/testing"

const { action, compose, when } = typebound<{}>()
const allowed = permission("shelf.reserve")
const held = event("shelf.held", fields({}))
const oldMail = job("email", fields({ to: "string" }))
const newMail = job("email", fields({ recipient: "string" }))
const reserve = action({
  name: "books.reserve", needs: allowed, input: fields({}),
  reads: () => null, refuse: [], effects: [held],
  change: () => [held.emit({})], receipt: fields({}),
})
function describe(updated: boolean) {
  const notify = updated
    ? when(held, { effects: [newMail], change: () => [newMail.enqueue({ recipient: "reader" })] })
    : when(held, { effects: [oldMail], change: () => [oldMail.enqueue({ to: "reader" })] })
  return compose({
    permissions: [allowed],
    modules: [{ name: "books", actions: [reserve] }, { name: "letters", reactions: [notify] }],
    ports: { who: () => null, now: () => 1, may: () => ({ kind: "no", ask: [] }), enqueue: () => {} },
  }).describe({ format: "manifest" })
}
const previous = describe(false)
for (const op of previous.operations) console.log(op.name, "needs", op.needs)
for (const rule of previous.reactions) console.log(rule.event, "->", rule.module, "->", rule.effects.join(", "))
for (const issue of compare(previous, describe(true))) console.log(issue.severity, issue.path)
```

```text
books.reserve needs shelf.reserve
shelf.held -> letters -> email
breaking job.email.payload.recipient
breaking job.email.payload.to
```

A previously queued message still contains `to`. Keep an old reader, drain that version or introduce a separate job name before deploying the new reader.

## Finding

Each entry in a [comparison](#compare) has `path`, `severity`, `before` and `after`. Missing values appear as null. `breaking` flags incompatible schemas, lost operations, handlers and refusals. `review` flags permission, ordering or effect changes. `additive` describes an independent addition or wider optional field. `unknown` indicates opaque schemas, computed results or missing binding information. See [upgrade notes](../README.md#upgrading-from-02).
