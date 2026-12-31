import assert from "node:assert/strict"
import { test } from "node:test"
import { app, create, event, machine, read, record, role, start, thing } from "typebound"
import { connect, remote } from "typebound/client"
import { http } from "typebound/http"
import { memory } from "typebound/memory"

const url = "https://notes.invalid"
const Note = record("note", {})
const who = role("author")
const note = thing(Note, {
  states: machine({ new: { post: "posted" }, posted: {} }),
  operations: { post: create(Note, { does: "Post a note.", who, sets: {}, emits: event("NotePosted", Note) }) },
  reads: {
    show: read(Note, { does: "Read one note.", who, shows: [] }),
    ping: read(Note, { does: "Check access.", who, gives: {} }),
  },
})
const notes = app({ name: "Notes", things: { note } })

test("an incomplete success is retried with the same request and ends in NoAnswer", async () => {
  const requests: (string | null)[] = []
  const me = connect<typeof notes>({
    url,
    async fetch(_, init) {
      requests.push(new Headers(init?.headers).get("idempotency-key"))
      return Response.json({ ok: true })
    },
  })
  const answer = await me.note.post({}, { request: "post-once" })
  assert.deepEqual(answer, { ok: false, error: { tag: "NoAnswer", request: "post-once" } })
  assert.deepEqual(requests, ["post-once", "post-once", "post-once"])
})

test("a call by id waits for a string id and state before reporting success", async () => {
  const done = { ok: true, id: "note-1", state: "posted" }
  const replies = [{ ...done, id: null }, { ...done, state: 1 }, done]
  const me = connect<typeof notes>({ url, fetch: async () => Response.json(replies.shift()) })
  assert.deepEqual(await me.note.show("note-1"), done)
})

test("a computed read can give back no fields, even when remote sends a request id", async () => {
  const live = start(notes, { store: memory(), work: { note: { ping: async () => ({}) } } })
  const handle = http(live, { who: () => ({ id: "writer", roles: ["author"] }) })
  const send: typeof fetch = (input, init) => handle(new Request(input, init))

  const me = connect<typeof notes>({ url, fetch: send })
  assert.deepEqual(await me.note.ping(), { ok: true })
  const ask = remote({ url, fetch: send })
  assert.deepEqual(await ask({ name: "note.ping", request: "check" }), { ok: true })
})
