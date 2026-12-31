# Engineering Taste

Adapted from capsule-exp-2/.aaron/TASTE.md for Typebound. Use the existing public result shape and Node test runner.

## Module Shape — Non-Negotiable

```
src/modules/<name>/
  README.md      what it owns · its invariants · how to test it
  types.ts       THE interface. Read this first.
  service.ts     the entry point's implementation
  internal/      everything only this module knows
  <name>.test.ts tests, through the interface only
```

No module imports from another module's `internal/`.
`types.ts` imports nothing from its own `internal/`.

## Code Style

- Short early returns and throws on one line without braces
- Declarative middleware over imperative chains
- Readable named operations over anonymous pipelines
- `const` by default; `let` only when mutation is the point
- Discriminated unions: `{ ok: true, value } | { ok: false, error }`
- Quantity as integer string with explicit scale — never a float

## Error Handling

```typescript
// Good: error as value
type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

```

Report unexpected defects with their original cause. Return named refusals for expected business outcomes.

## Testing

- Test through the interface: `updateAccess(state, action)` → assert on result
- No mocking frameworks. Fakes at the edges only.
- Assert what a person could see, not internal mechanics.
- `node:test` for the supported Node versions
- Each test file exercises one module's interface

## Observability

- A wide event from the first request and job attempt
- OpenTelemetry trace context carried where supported
- One operation owner emits one redacted outcome per attempt
- Business receipts separate from diagnostic traces
- Private markers for consent-aware redaction

## Naming

| Concept | Use | Avoid |
|---------|-----|-------|
| A unit with an interface | module | component, service |
| What a caller must know | interface | API, contract |
| Where behaviour changes without editing | seam | boundary |
| A concrete implementation at a seam | adapter | provider, handler |
| Behaviour per unit of interface learned | depth | abstraction level |
| A durable result for one request | receipt | log, ack |
| One execution effort | attempt | try, run |
| Sanitized terminal description | wide event | log entry |
