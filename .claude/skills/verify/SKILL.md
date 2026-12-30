---
name: verify
description: Check a Typebound change by using the packed library the way somebody who installed it would.
---

Work in a temporary folder outside the repository. Always use the packed file, never `src` or `dist` directly.

## Install it

```sh
bun install --frozen-lockfile && bun run build
npm pack --ignore-scripts --pack-destination "$DIR"
cd "$DIR/app" && npm init -y && npm pkg set type=module && npm install ../typebound-*.tgz
```

## Two ways in

- **The extended tutorial.** Copy every docs/tutorial.md block that starts with `// some/path.ts` into that path. Blocks marked `, at the end` are added to the file. Then `node main.ts`, and `npx typebound read|approve|check|gaps|brief factory.ts`.
- **A real server.** Copy `test/fixtures/factory` to `factory/`, and the blocks from `docs/running.md` the same way. Write a `sign-in.ts` that exports `personFor(key)` and gives each person `roles` and the same `scope`. Then `node server.ts` and use `curl`. It keeps its data in SQLite, so it can be killed and started again.

## Worth driving

- Approve a plan, change it, and see that `check` notices: a rule, a role, a missing refusal, and a value or function that a rule uses from elsewhere.
- Overspend, use the wrong role, use somebody else's run, and send the same `idempotency-key` twice and then with different input.
- `kill -9` the server just after `run/open`. After a restart the run should reach `working`.
- `/mcp` `tools/list` for each role. Only roles with `{ agent: true }` get tools, so an empty list for a manager is right.

## Watch out for

- Outside calls run about once a second, so wait before looking for `working`.
- `bun run test:convex` needs to download a Convex backend from GitHub. Where that is blocked, only CI can run it.
