# AG Chat

Run `bun install --frozen-lockfile` then `bun run example` at the repository root. Open http://127.0.0.1:4317 in a trusted local checkout. Use a disposable checkout if you want to keep your working tree clean.

1. Select **Add a live word count** and send it. Look at the current source with **Source**.
2. Compare the exact replacement with the original. Decline to leave the file alone or apply to write [composer.js](src/modules/workspace/internal/composer.js).
3. Reload the chat and type a few words. Look at **Work board** to reopen the request. Try preparing two different changes before accepting either. The second approval should report outdated source.
4. Restart the server to inspect history. SQLite under `.state/` retains requests, source snapshots, patches and Pi sessions locally. Keep that directory private.

## What runs

[Typebound](src/modules/board/service.ts) owns the job, the permitted transitions and approval. Inspection and verification are deterministic host operations. [The engineer](src/modules/crew/service.ts) uses one Pi Durable conversation per job. The host explicitly loads the local [prompt, skill and tool](packages/chat). The default Pi faux provider supplies scripted tool calls for three recipes. Each recipe replaces the composer enhancement, including any earlier enhancement.

For free-form requests set `FACTORY_MODEL` to an OpenAI model ID supported by the installed Pi provider and supply `OPENAI_API_KEY` in the launching environment. Restart. This sends the brief and composer source to the provider and can incur charges.

## Review boundary

Only the composer is editable. Treat proposals as untrusted browser JavaScript. Review every line before applying. Syntax and source checks do not establish safety or behavior. Accepted code runs with the page's authority after reload. The server is for a single trusted local user. Keep it on loopback. Avoid simultaneous external writes during application. The file rename and database receipt are separate operations. On restart the host recognizes a previously applied patch by its output digest.

This first workflow has fixed roles and ordered steps. Dynamic agent creation, arbitrary package installation, MCP configuration and general dependency graphs remain outside this example.
