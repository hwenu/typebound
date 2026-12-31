import { app, create, event, fixed, machine, operation, read, record, role, start, text, thing } from "typebound"
import type { Work } from "./types.ts"
import { sqlite } from "typebound/sqlite"

const lead = role("lead", { agent: true })
const scout = role("scout", { agent: true })
const engineer = role("engineer", { agent: true })
const reviewer = role("reviewer", { agent: true })
const owner = role("owner")
const Job = record("job", { brief: text, report: text, patch: text, proof: text })

export const factory = app({
  name: "factory",
  things: {
    job: thing(Job, {
      states: machine({
        new: { plan: "inspect" },
        inspect: { inspected: "build", cancel: "cancelled" },
        build: { proposed: "check", cancel: "cancelled" },
        check: { verified: "review", cancel: "cancelled" },
        review: { approve: "approved", cancel: "cancelled" },
        approved: { applied: "done", stale: "outdated" },
        cancelled: {},
        done: {},
        outdated: {},
      }),
      operations: jobOperations(),
      reads: {
        lookup: read(Job, {
          does: "Find one request and its evidence.",
          who: owner,
          shows: ["brief", "report", "patch", "proof"],
        }),
      },
    }),
  },
})

export function openBoard(path: string) {
  const store = sqlite(factory, path)
  const live = start(factory, { store })
  const as = (name: string) => live.as({ id: name, roles: [name] }).job
  const ownerJobs = as("owner")

  async function get(id: string) {
    const result = await ownerJobs.lookup(id)
    if (!result.ok) throw new Error(result.error.tag)
    return result
  }

  // The single-owner host needs every job for recovery. Public collection reads stop at 200.
  async function list(): Promise<Work[]> {
    const rows = await store.transaction((tx) =>
      tx.find(Job.name, {
        match: { scope: "" },
        order: ["since", "newest"],
        limit: Number.MAX_SAFE_INTEGER,
      }),
    )
    return rows.map(({ id, state, brief, report, patch, proof }) => {
      if (
        typeof state !== "string" ||
        typeof brief !== "string" ||
        typeof report !== "string" ||
        typeof patch !== "string" ||
        typeof proof !== "string"
      )
        throw new TypeError("Invalid stored job " + id)
      return { id, state, brief, report, patch, proof }
    })
  }

  return {
    get,
    list,
    lead: as("lead"),
    scout: as("scout"),
    engineer: as("engineer"),
    reviewer: as("reviewer"),
    owner: ownerJobs,
    close: store.close,
  }
}

function jobOperations() {
  return {
    plan: create(Job, {
      does: "Open a change request.",
      who: lead,
      input: { brief: text },
      sets: { brief: "input", report: fixed("Pending"), patch: fixed("Pending"), proof: fixed("Pending") },
      emits: event("Planned", Job),
    }),
    inspected: operation(Job, {
      does: "Hand source findings to the engineer.",
      who: scout,
      input: { report: text },
      sets: { report: "input" },
      emits: event("Inspected", Job),
    }),
    proposed: operation(Job, {
      does: "Submit one patch for checking.",
      who: engineer,
      input: { patch: text },
      sets: { patch: "input" },
      emits: event("Proposed", Job),
    }),
    verified: operation(Job, {
      does: "Record passing checks.",
      who: reviewer,
      input: { proof: text },
      sets: { proof: "input" },
      emits: event("Verified", Job),
    }),
    approve: operation(Job, {
      does: "Authorize this exact patch.",
      who: owner,
      emits: event("Approved", Job),
    }),
    applied: operation(Job, { does: "Confirm the file was saved.", who: lead, emits: event("Applied", Job) }),
    stale: operation(Job, { does: "Reject a changed file.", who: lead, emits: event("Outdated", Job) }),
    cancel: operation(Job, {
      does: "Close without changing source.",
      who: owner,
      emits: event("Cancelled", Job),
    }),
  }
}
