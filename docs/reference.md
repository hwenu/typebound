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

`Ports<Reader, Writer>` requires `who(db)` and `now(db)`. Optional functions are `may(db, question)`, `grants(db, actor)`, `enqueue(tx, job)`, and the three [history methods](host.md#add-history). Each may be asynchronous. A [policy](../README.md#decide-who-can-act) receives person, scope, permission name as `needs`, input and optional resource as `on`. Return a kind of yes or a kind of no with an `ask` list and optional `needs` and `about`.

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
