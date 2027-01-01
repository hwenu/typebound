# Stores

Defines the transaction interface and shared ordering rules. memory.ts, sqlite.ts, and indexeddb.ts are separate entry points so a memory or browser consumer never loads SQLite. sql.ts holds what every SQLite has in common. Each transaction commits all changes or none.

Read [the types](types.ts) and [implementation](service.ts). After building, run `node --test src/modules/stores/*.test.ts`.
