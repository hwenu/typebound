export { fields, TypeboundError, type Schema, type ShapeDescription } from "./schema.js"
export { event, job, permission, save } from "./effects.js"
import { actions } from "./action.js"
import { views } from "./view.js"
import { writes } from "./effects.js"
import { guards, reactions } from "./rules.js"
import { assembler } from "./compose.js"

type Library<R, W extends R> = {
  action: ReturnType<typeof actions<R, W>>
  view: ReturnType<typeof views<R, W>>
  write: ReturnType<typeof writes<W>>
  guard: ReturnType<typeof guards<R>>
  when: ReturnType<typeof reactions<W>>
  compose: ReturnType<typeof assembler<R, W>>
}

export function typebound<R, W extends R = R>(): Library<R, W> {
  return {
    action: actions<R, W>(),
    view: views<R, W>(),
    write: writes<W>(),
    guard: guards<R>(),
    when: reactions<W>(),
    compose: assembler<R, W>(),
  }
}
export type { Ports, Actor, Answer, Entry } from "./host.js"
export type { Reasons } from "./compose.js"
export { machine } from "./machine.js"

// TypeScript names these when another library exports an inferred operation or host.
// These exports add no runtime imports.
export type { Action } from "./action.js"
export type { View, Listing } from "./view.js"
export type { Data } from "./schema.js"
export type { Public } from "./compose.js"
export type { Call, Header, Operation, Probe } from "./host.js"
export type { Awaitable, Key, Effect, Event, Message, Write } from "./effects.js"
export type { Guard, Reaction } from "./rules.js"
export type { Manifest, Description } from "./manifest.js"
export type { Attempt } from "./attempt.js"
export type { Runtime } from "./runtime.js"

export type {
  Observation,
  Observer,
  Diagnostics,
  Stage,
  StepCounts,
  Link as JobLink,
  Failure as DiagnosticFailure,
} from "./observation.js"
export { observerStats } from "./observe.js"
