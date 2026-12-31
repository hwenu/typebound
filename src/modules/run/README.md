# Run

Runs one attempt. Both the SDK and host adapters enter through ask in attempt.ts. Only perform.ts applies a transition. A refused follow-up must leave the original records unchanged. Run outside.test.ts too when changing deadlines or retries.

Read [the types](types.ts) and [implementation](service.ts). After building, run `node --test src/modules/run/*.test.ts`.
