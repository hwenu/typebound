# Typebound

Read [.rules/TASTE.md](.rules/TASTE.md) before changing a module. The engineering conventions come from capsule-exp-2 and the [module](.rules/modules.md), [TypeScript](.rules/typescript.md) and [failure](.rules/errors.md) rules from capxul-redux.

Keep public package imports stable. Use named operations, short guards and one authoritative path for each state change. Keep optional adapters independently importable. Test through the installed interface. Use Node for the consumer tests and Bun for dependency management and commands.

Keep expected refusals in the plan. Capture foreign exceptions with ok or okSync and preserve the cause for diagnostics. Never convert a lost response into a definite refusal. Transaction failures must still abort the host transaction.

Custom Oxlint rules live under tools/lint/rules. Keep verification with its fixture or consumer under test. Run bun run test and run bun run test:cloudflare and bun run test:convex for host changes.
