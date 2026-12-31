---
id: modules
version: 1
phases: architecture tickets spike build repair review
severity: blocking
enforcement: review test
---

# Public interfaces and dependency changes

Put ordering and failure handling behind the smallest useful interface. Keep internal paths private. Delete wrappers that only rename a call.

## Evidence

Exercise the public entry from a clean consumer. Show where complexity goes if the proposed module disappears.

## Review

What must every caller remember to do correctly?

## Exception

Retain a compatibility export only with its remaining consumers and removal condition.
