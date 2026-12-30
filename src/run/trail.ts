import type { Broken } from "./answers.js"
import { spanId, type Span } from "../signals/signal.js"

/** Times each step of one attempt and keeps them in a tree. */
export type Trail = {
  readonly trace: string
  readonly spans: Span[]
  readonly time: <T>(
    name: string,
    kind: Span["kind"],
    parent: string | null,
    work: (span: string) => Promise<T>,
    outcome: (result: T) => string,
  ) => Promise<T>
}

export function trail(trace: string, clock: () => number): Trail {
  const spans: Span[] = []
  return {
    trace,
    spans,
    async time(name, kind, parent, work, outcome) {
      const span = spanId()
      const at = clock()
      const elapsed = stopwatch()
      const about = { trace, span, parent, name, kind, at }
      try {
        const result = await work(span)
        spans.push({ ...about, ms: elapsed(), status: "ok", outcome: outcome(result) })
        return result
      } catch (error) {
        const outcome: Broken["tag"] = "Broken"
        spans.push({ ...about, ms: elapsed(), status: "error", outcome, bug: placeOf(error) })
        throw error
      }
    },
  }
}

/** Real time taken, whatever the app's own clock says. */
export function stopwatch(): () => number {
  // Some hosts, such as a Convex mutation, have no fine clock.
  const read = typeof performance === "undefined" ? Date.now : () => performance.now()
  const started = read()
  return () => Math.round((read() - started) * 1000) / 1000
}

/** Where a bug is, without its message. A message can hold somebody's data. */
export function placeOf(error: unknown): { type: string; where: string } {
  if (!(error instanceof Error)) return { type: typeof error, where: "unknown" }
  const frame = error.stack?.split("\n").find((line) => /^\s*at /.test(line)) ?? ""
  return { type: error.name, where: frame.trim().replace(/^at /, "") || "unknown" }
}
