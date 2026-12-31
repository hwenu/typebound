---
id: typescript
version: 1
phases: architecture build repair review
severity: blocking
enforcement: lint review test
lint: short-guard public-interface-first function-spacing complex-try-block
---

# Source shape, types and naming

Name intent at the public entry. Put required setup before use and public operations before private helpers. Keep short guards readable and separate functions. Avoid fabricated casts, hidden defaults and unvalidated values.

## Evidence

Fold bodies and trace one normal and one failed path. Run type checks and lint a deliberate negative example.

## Review

Can the public outline mislead a reader or a type checker?

## Exception

Never reorder executable initialization or discard a meaningful comment to satisfy a style suggestion.
