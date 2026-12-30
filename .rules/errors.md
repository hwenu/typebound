---
id: errors
version: 1
phases: spec design architecture build repair verify review
severity: blocking
enforcement: review test
---

# Expected refusals, outages, interruption and unexpected failures

Name each reachable outcome and safe next action. Preserve original cause and safe support reference. Distinguish pre-dispatch refusal, post-dispatch uncertainty and observer cancellation.

## Evidence

Trigger each reachable branch from its caller and verify the next action, receipt, diagnostics and forbidden effects.

## Review

What evidence lets the caller safely retry, check or stop?

## Exception

A public response can intentionally collapse private distinctions. Verify the safe internal reason separately.
