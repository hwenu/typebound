# Result

Use ok for callbacks that can return a promise and okSync for synchronous calls. Check the ok discriminator even when the value or error is undefined. Return the original cause to the caller. The caller owns reporting, rollback and recovery.

Read [the types](types.ts) and [implementation](service.ts). After building, run `node --test src/modules/result/*.test.ts`.
