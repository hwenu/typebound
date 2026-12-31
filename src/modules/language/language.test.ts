import assert from "node:assert/strict"
import { test } from "node:test"
// A whole plan written in one place, with nothing named first. It has to type the same as one in folders.
import {
  app,
  create,
  event,
  machine,
  match,
  minutes,
  noAnswer,
  operation,
  optional,
  outside,
  read,
  record,
  role,
  start,
  system,
  text,
  thing,
  worked,
} from "typebound"
import { memory } from "typebound/memory"

const someone = role("someone")
const Note = record("note", { words: text, link: optional(text) })
const Shared = event("Shared", Note)
const link = operation(Note, {
  does: "Keep the link.",
  who: system,
  input: { link: text },
  sets: { link: "input" },
  emits: event("Linked", Note),
})
const lose = operation(Note, { does: "No link came back.", who: system, emits: event("Unlinked", Note) })
const fail = operation(Note, { does: "It was refused.", who: system, emits: event("Refused", Note) })

export const notes = app({
  name: "notes",
  things: {
    note: thing(Note, {
      states: machine({
        new: { write: "draft" },
        draft: { share: "sharing" },
        sharing: { link: "shared", lose: "draft", fail: "draft" },
        shared: {},
      }),
      operations: {
        write: create(Note, {
          does: "Write it.",
          who: someone,
          input: { words: text },
          sets: { words: "input" },
          emits: event("Written", Note),
        }),
        share: operation(Note, { does: "Share it.", who: someone, emits: Shared }),
        link,
        lose,
        fail,
      },
      outside: {
        publish: outside(Note, {
          does: "Publish it.",
          after: Shared,
          gives: { link: text },
          within: minutes(1),
          ifUnsure: "send again",
          worked: link,
          refused: fail,
          noAnswer: lose,
        }),
      },
    }),
  },
})
const publish = { send: async () => (Math.random() > 2 ? noAnswer() : worked({ link: "x" })) }
const me = start(notes, { store: memory(), work: { note: { publish } } }).as({ id: "me", roles: ["someone"] })
match(await me.note.write({ words: "hi" }), {
  ok: ({ id, state }) => id + state,
  NotAllowed: () => "",
  BadInput: () => "",
  RequestReused: () => "",
  Broken: () => "",
})

const plain = app({
  name: "plain",
  things: {
    note: thing(Note, {
      states: machine({ new: { write: "draft" }, draft: {} }),
      operations: {
        write: create(Note, {
          does: "Write it.",
          who: someone,
          input: { words: text },
          sets: { words: "input" },
          emits: event("Written", Note),
        }),
      },
      reads: {
        all: read(Note, { does: "Every note.", who: someone, where: { state: "draft" }, shows: ["words"] }),
      },
    }),
  },
  when: [],
})
const live = start(plain, { store: memory() }).as({ id: "me", roles: ["someone"] })
test("an inline plan writes and reads through the typed client", async () => {
  const written = await live.note.write({ words: "hello" })
  assert.ok(written.ok)
  const all = await live.note.all()
  const first: string | undefined = all.ok ? all.found[0]?.words : undefined
  assert.equal(first, "hello")
})
