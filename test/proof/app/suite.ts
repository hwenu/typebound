// The same assertions run inside a real Convex action and directly in Node.
import type { Order } from "./desk.ts"

type Target = {
  submit: (order: Order) => Promise<{ kind: string; because?: string; ticket?: string; desk?: string }>
  inspect: () => Promise<{ entries: string[]; receipts: number; jobs: string[]; prints: number }>
  claim: (id: string, now: number) => Promise<{ attempt: number } | null>
  end: (
    id: string,
    attempt: number,
    sent: boolean,
    now: number,
  ) => Promise<{ state: string; waitMs: number | null } | null>
  carry: (id: string, now: number) => Promise<void>
  state: (id: string) => Promise<{ state: string; tries: number; at: number } | null>
}
export const first: Order = {
  request: "reserve",
  book: "Odyssey",
  person: "ada",
  scope: "east",
  access: true,
  cancel: false,
  fault: "",
}
export function equal(actual: unknown, expected: unknown, label: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw Error(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual))
}

export async function exercise(db: Target) {
  const ask = (changes: Partial<Order> = {}) => db.submit({ ...first, ...changes })
  const counts = async (entries: string[], receipts: number, jobs: number, prints: number) => {
    const snapshot = await db.inspect()
    equal(snapshot.entries, entries, "business writes")
    equal(snapshot.receipts, receipts, "completed receipts")
    equal(snapshot.jobs.length, jobs, "open jobs")
    equal(snapshot.prints, prints, "printed copies")
    return snapshot.jobs
  }
  for (const fault of ["write", "schedule", "job", "receipt"]) {
    let interrupted = false
    try {
      await ask({ fault })
    } catch (error) {
      if (!String(error).includes("stop at " + fault)) throw error
      interrupted = true
    }
    equal(interrupted, true, "fault reached " + fault)
    await counts([], 0, 0, 0)
  }
  equal((await ask({ book: "" })).because, "empty", "plain refusal")
  await counts([], 0, 0, 0)
  const closed = { request: "closed", book: "closed" }
  for (let i = 0; i < 2; i++) equal((await ask(closed)).because, "closed", "counted refusal")
  equal((await ask({ request: "closed" })).kind, "otherTerms", "changed refusal")
  await counts(["declined"], 0, 0, 0)

  const orders = await Promise.all([ask(), ask(), ask()])
  equal(orders.map((x) => x.kind).sort(), ["already", "already", "done"], "concurrent replay")
  for (const answer of orders) equal([answer.desk, answer.ticket], ["pickup", "ticket-1"], "recorded scope")
  const [id] = await counts(["declined", "reserved"], 1, 1, 0)
  if (!id) throw Error("Missing pending order")
  for (const change of [{ book: "Iliad" }, { cancel: true }, { scope: "west" }])
    equal((await ask(change)).kind, "otherTerms", "request terms")
  equal((await ask({ person: null })).kind, "signedOut", "sign-out")
  equal((await ask({ access: false })).ticket, "withheld", "revoked live access")
  equal((await ask({ access: false, request: "new" })).kind, "denied", "new request after revocation")

  // The printer accepts the item, but the first acknowledgement is lost.
  await db.carry(id, 0)
  equal((await db.state(id))?.at, 1000, "first retry")
  await db.carry(id, 999)
  equal((await db.state(id))?.tries, 1, "early timer")
  await counts(["declined", "reserved"], 1, 1, 1)
  await db.carry(id, 1000)
  equal((await db.state(id))?.state, "sent", "second attempt")
  equal(await db.claim(id, 2000), null, "sent job stays closed")
  await counts(["declined", "reserved"], 1, 0, 1)

  equal((await ask({ person: "sam" })).kind, "done", "same request, another person")
  const [lease] = await counts(["declined", "reserved", "reserved"], 2, 1, 1)
  if (!lease) throw Error("Missing second order")
  const attempts = await Promise.all([db.claim(lease, 0), db.claim(lease, 0)])
  equal(attempts.filter(Boolean).length, 1, "one active claim")
  equal(await db.claim(lease, 59999), null, "active lease")
  equal((await db.claim(lease, 60000))?.attempt, 2, "recovered lease")
  equal(await db.end(lease, 1, true, 60001), null, "stale report")
  equal((await db.end(lease, 2, false, 60001))?.waitMs, 2000, "second retry")
  const day = 86400000
  equal((await db.claim(lease, day - 1))?.attempt, 3, "before expiry")
  equal(await db.claim(lease, day), null, "expiry preserves an active lease")
  equal((await db.state(lease))?.state, "sending", "in flight")
  equal((await db.end(lease, 3, false, day + 1))?.state, "gaveUp", "stop retrying after expiry")
  equal(await db.end(lease, 3, true, day + 2), null, "late success cannot reopen an expired job")
  equal((await ask({ person: "sam" })).kind, "already", "job expiry preserves request receipts")
  await counts(["declined", "reserved", "reserved"], 2, 0, 1)
}
