# Cloudflare

Exposes durable, which runs a plan inside one Durable Object. types.ts describes the storage it needs. Tables and queries come from [the shared SQLite code](../stores/sql.ts). The alarm is saved in the same transaction as the change that needs it. Run bun run test:cloudflare for Cloudflare's own runtime.

Read [the types](types.ts) and [implementation](service.ts). After building, run `node --test src/modules/cloudflare/*.test.ts`.
