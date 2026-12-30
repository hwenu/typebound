# Typebound

Describe an application's records, roles, operations, refusals and events in TypeScript. Typebound runs the same rules through a typed client, HTTP, CLI and agent tools.

Install with `bun add typebound`. The library runs on Node 22.18 or later.

## Build the chat you’re in

[AG Chat](examples/factory/README.md) uses Typebound and Pi Durable to propose a change to its own source.

```sh
bun install --frozen-lockfile
bun run example
```

Open http://127.0.0.1:4317, select **Add a live word count**, and send the request. Review the JavaScript before applying. Approval edits the checkout. Reload the chat and type to see the result.

Local recipes use scripted model responses. The [factory guide](examples/factory/README.md) explains live model configuration and the approval boundary. For a smaller in-memory walkthrough see [edit review](examples/edit-review/README.md).

## Reference

Start with [one complete workflow](examples/workflow/app.ts). Its opening function shows how the events connect tasks, runs and questions.

- [Language](docs/language.md)
- [Execution and storage](docs/how-it-works.md)
- [Running a server](docs/running.md)
- [Extended tutorial](docs/tutorial.md)
- [Development and tests](CONTRIBUTING.md)
