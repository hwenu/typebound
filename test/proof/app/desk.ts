import { fields, job, save, typebound, type Observer, type Ports } from "typebound"

export const print = job("desk.print", fields({ book: "string" }))
export type Order = {
  request: string
  book: string
  person: string | null
  scope: string
  access: boolean
  cancel: boolean
  fault: string
}

export function desk<T>(write: (tx: T, kind: string) => Promise<void>) {
  const { action, compose, write: effect } = typebound<T>()
  const record = effect("desk.record", async (tx, kind: string) => {
    await write(tx, kind)
    return { number: 1 }
  })
  const reserve = action({
    name: "desk.reserve",
    needs: "membership",
    input: fields({ book: "string" }),
    reads: () => null,
    refuse: [
      ["empty", ({ input }) => !input.book],
      ["closed", ({ input }) => input.book === "closed", () => [record("declined")]],
    ],
    effects: [record, print],
    change: ({ input }) => [save(record("reserved")), print.enqueue(input)],
    receipt: fields({ number: "number" }),
    file: () => "pickup",
    result: (_, { actor, receipt }) => ({
      ticket: actor.grants.includes("collect") ? "ticket-" + receipt.number : "withheld",
      desk: actor.scope,
    }),
  })
  const cancel = action({
    name: "desk.cancel",
    needs: "membership",
    input: fields({ book: "string" }),
    reads: () => null,
    refuse: [],
    effects: [],
    change: () => [],
    receipt: fields({}),
  })
  const modules = [{ name: "desk", actions: [reserve, cancel] }]
  async function submit(
    tx: T,
    call: Order,
    store: Required<Pick<Ports<T, T>, "history" | "enqueue">>,
    observe?: Observer,
  ) {
    let steps = 0
    const app = compose({
      modules,
      observe,
      ports: {
        who: () => call.person,
        now: () => 0,
        may: () => (call.access ? { kind: "yes" } : { kind: "no", ask: [] }),
        grants: () => (call.access ? ["collect"] : []),
        enqueue: store.enqueue,
        history: {
          ...store.history,
          async add(tx, line) {
            await store.history.add(tx, line)
            if (call.fault === "receipt") throw Error("stop at receipt")
          },
        },
      },
      testing: {
        afterStep() {
          if (call.fault === ["write", "job"][steps++]) throw Error("stop at " + call.fault)
        },
      },
    })
    const args = { input: { book: call.book }, request: call.request, scope: call.scope }
    if (call.cancel) return app.run(cancel, tx, args)
    return app.run(reserve, tx, args)
  }
  return { modules, submit }
}
