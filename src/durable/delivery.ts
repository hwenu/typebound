import { TypeboundError } from "../schema.js"

export const MAX_BACKOFF_MS = 5 * 60_000
export const ERRAND_LIFE_MS = 24 * 60 * 60_000

export type RetryPolicy = Readonly<{
  initialMs: number
  maxMs: number
  leaseMs: number
  lifetimeMs: number
}>
const defaults: RetryPolicy = Object.freeze({
  initialMs: 1000,
  maxMs: MAX_BACKOFF_MS,
  leaseMs: 60_000,
  lifetimeMs: ERRAND_LIFE_MS,
})

export function retryPolicy(options: Partial<RetryPolicy> = {}): RetryPolicy {
  const policy = { ...defaults, ...options }
  for (const [name, ms] of Object.entries(policy)) {
    if (!Object.hasOwn(defaults, name) || !Number.isSafeInteger(ms) || ms <= 0)
      throw new TypeboundError("composition", "Invalid retry option " + name)
  }
  if (policy.initialMs > policy.maxMs) throw new TypeboundError("composition", "Retry delay exceeds maximum")
  return Object.freeze(policy)
}

export type DeliveryState = {
  readonly state: "waiting" | "sending" | "sent" | "gaveUp"
  readonly createdAt: number
  readonly at: number
  readonly tries: number
  readonly policy?: RetryPolicy | undefined
}
export type DeliveryResult = { state: "waiting"; waitMs: number } | { state: "sent" | "gaveUp"; waitMs: null }

export function timestamp(now: number) {
  if (!Number.isSafeInteger(now))
    throw new TypeboundError("request", "Expected an integer timestamp in milliseconds")
  return now
}

/** Only a due lease can be replaced. A test may wake a waiting job early. */
export function claimDelivery(
  row: DeliveryState,
  now: number,
  force = false,
): { state: "sending"; tries: number; at: number } | { state: "gaveUp" } | null {
  timestamp(now)
  if (row.state !== "waiting" && row.state !== "sending") return null
  if (row.at > now && !(force && row.state === "waiting")) return null
  const policy = row.policy ? retryPolicy(row.policy) : defaults
  if (now - row.createdAt >= policy.lifetimeMs) return { state: "gaveUp" }
  return { state: "sending", tries: row.tries + 1, at: timestamp(now + policy.leaseMs) }
}

/** Store this decision atomically with the read that established attempt ownership. */
export function finishDelivery(
  row: DeliveryState,
  attempt: number,
  sent: boolean,
  now: number,
): DeliveryResult | null {
  timestamp(now)
  if (row.state !== "sending" || row.tries !== attempt) return null
  if (sent) return { state: "sent", waitMs: null }
  const policy = row.policy ? retryPolicy(row.policy) : defaults
  if (now - row.createdAt >= policy.lifetimeMs) return { state: "gaveUp", waitMs: null }
  const waitMs = Math.min(policy.initialMs * 2 ** (attempt - 1), policy.maxMs)
  timestamp(now + waitMs)
  return { state: "waiting", waitMs }
}
