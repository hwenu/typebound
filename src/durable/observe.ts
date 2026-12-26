import { jobLink, revisions } from "../correlation.js"
import type { Diagnostics } from "../observation.js"
import { begin, failure } from "../observe.js"
import type { Carriers } from "./carriers.js"
import type { DeliveryResult } from "./delivery.js"

/** Track the worker separately from the system operation that records its report. */
export function delivery<C>(
  host: Diagnostics<C> | undefined,
  ctx: C,
  registry: Carriers<C>,
  store: string,
  id: string,
) {
  if (!host?.observe) return
  const send = begin(host, ctx, revisions.get(registry)?.() ?? null)
  if (!send) return
  let job: string | null = null
  let claimed: { name: string | null; attempt: number } | undefined
  let wake: "clock" | "claim" | "lookup" | "schedule" = "clock"
  let carrier: "done" | "retry" | "failed" = "failed"
  let reported: "done" | "already" | undefined
  let delay: number | null = null
  return {
    claim() {
      wake = "claim"
    },
    lookup() {
      wake = "lookup"
    },
    early() {
      wake = "schedule"
    },
    skipped(state?: "early" | "gaveUp" | "skipped") {
      const outcome = state ?? "skipped"
      send((base) => ({
        ...base,
        kind: "wake",
        name: null,
        job: state ? jobLink(store, id) : null,
        stage: wake,
        outcome,
      }))
    },
    start(kind: string, attempt: number) {
      const name = registry.bindings?.find((b) => b.name === kind)?.name ?? null
      claimed = { name, attempt }
      job = jobLink(store, id)
    },
    delivered(result: "done" | "retry") {
      carrier = result
    },
    scheduling(result: "done" | "already", waitMs: number) {
      reported = result
      delay = waitMs
    },
    finish(result: DeliveryResult | null, report: "done" | "already" | "stale" | "rejected") {
      const task = claimed
      const outcome = carrier
      if (!task || outcome === "failed") return
      send((base) => {
        const info = { ...base, ...task, job, kind: "delivery" } satisfies {
          kind: "delivery"
          name: string | null
          attempt: number
          job: string | null
        } & typeof base
        if (report === "stale")
          return { ...info, stage: "report", carrier: outcome, outcome: "stale", report, waitMs: null }
        if (result && report !== "rejected") {
          if (result.state === "waiting" && outcome === "retry")
            return {
              ...info,
              stage: reported ? "schedule" : "report",
              carrier: outcome,
              outcome: result.state,
              report,
              waitMs: result.waitMs,
            }
          if (result.state === "sent" && outcome === "done")
            return { ...info, stage: "report", carrier: outcome, outcome: result.state, report, waitMs: null }
          if (result.state === "gaveUp" && outcome === "retry")
            return { ...info, stage: "report", carrier: outcome, outcome: result.state, report, waitMs: null }
        }
        return {
          ...info,
          stage: "report",
          carrier: outcome,
          outcome: "rejected",
          report: "rejected",
          waitMs: null,
        }
      })
    },
    failed(error: unknown) {
      send((base) =>
        claimed
          ? {
              ...base,
              kind: "delivery",
              ...claimed,
              job,
              carrier,
              ...failure(error),
              stage: reported ? "schedule" : carrier === "failed" ? "carrier" : "report",
              report: reported ?? (carrier === "failed" ? "skipped" : "failed"),
              waitMs: delay,
            }
          : { ...base, kind: "wake", name: null, job, stage: wake, ...failure(error) },
      )
    },
  }
}
