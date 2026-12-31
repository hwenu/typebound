# Working on Typebound

Use Bun 1.5.0 and Node 22.18 or later. Start with `bun install --frozen-lockfile` and `bun run test`. Run `bun run example` to watch [a software factory](examples/factory/README.md) take one change from a plan to `main`.

## Where changes belong

[The library](src/index.ts) and [the CLI](src/main.ts) are the entry points. [package.json](package.json) maps public subpaths to independently loadable adapters. Cross-module imports use Node's `#modules/` alias so the installed package needs no bundler plugin.

| Module | Responsibility |
| --- | --- |
| [language](src/modules/language/README.md) | Declare what can happen. |
| [plan](src/modules/plan/README.md) | Validate and describe those declarations. |
| [run](src/modules/run/README.md) | Execute an operation and its consequences. |
| [stores](src/modules/stores/README.md) | Save a complete transaction. |
| [reach](src/modules/reach/README.md) | Adapt clients, HTTP, CLI and agent tools. |
| [cloudflare](src/modules/cloudflare/README.md) | Host the engine in a Durable Object. |
| [convex](src/modules/convex/README.md) | Host the engine on Convex. |
| [signals](src/modules/signals/README.md) | Observe each attempt. |
| [result](src/modules/result/README.md) | Capture thrown and rejected causes. |

## Checking a change

- `bun run format` applies Oxfmt. `bun run lint` runs Oxlint with [our rules](tools/lint/rules).
- `bun run test` builds, checks the example and [negative type cases](test/mistakes.ts), runs module and documentation tests, runs the example and [installs the tarball](test/package/package.mjs) into an empty project. Keep each marked type error on the line after its marker.
- `bun run test:cloudflare` installs the package in a clean project and runs [the same checks](test/proof/suite.ts) in a Durable Object, on the runtime Cloudflare uses.
- `bun run test:convex` installs the package with Convex and runs [the proof](test/proof) on a local backend. Run `node test/convex.mjs --types-only` after building to check the consumer without downloading a backend.

The [workflow example](examples/workflow/app.ts) exercises deadlines, external work, multi-record transactions and plan drift. The tests consume that same plan. The [software factory](examples/factory/README.md) is a whole app: a manager agent that creates other agents, on SQLite and Pi Durable.
