# Stores

Defines the transaction interface and shared ordering rules. memory.ts and sqlite.ts are separate entry points so a memory consumer never loads SQLite. Each transaction commits all changes or none.

Read [the types](types.ts) and [implementation](service.ts). After building, run `node --test src/modules/stores/*.test.ts`.
