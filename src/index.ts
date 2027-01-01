// The language: what you write in a plan.
export { app, on, onEach } from "#modules/language/service.js"
export { thing } from "#modules/language/thing.js"
export { record } from "#modules/language/service.js"
export { machine } from "#modules/language/machine.js"
export { create, fixed, operation } from "#modules/language/operation.js"
export { read } from "#modules/language/read.js"
export { error } from "#modules/language/error.js"
export { event } from "#modules/language/event.js"
export { role, system } from "#modules/language/role.js"
export { outside } from "#modules/language/outside.js"
export {
  boolean,
  choice,
  described,
  group,
  id,
  integer,
  list,
  logged,
  number,
  optional,
  person,
  text,
  time,
  unique,
} from "#modules/language/fields.js"
export { days, hours, minutes, seconds } from "#modules/language/time.js"
export type { Asking, AskingNew } from "#modules/language/types.js"

// Running it: join a plan to a database and the code it still needs.
export { start } from "#modules/run/service.js"
export type { Live } from "#modules/run/service.js"
export { match } from "#modules/run/answers.js"
export { noAnswer, refused, worked } from "#modules/run/work.js"
export type { Ending, Work, WorkFor } from "#modules/run/work.js"
export type { Client } from "#modules/run/client.js"
export type { Actor } from "#modules/language/role.js"

// Names TypeScript needs when it writes .d.ts files for a plan. You won't write these yourself.
export type { App, Link } from "#modules/language/service.js"
export type { ErrorMaker, ErrorOf, Refusal } from "#modules/language/error.js"
export type { EventOf } from "#modules/language/event.js"
export type { Field } from "#modules/language/fields.js"
export type { Fixed, Operation, Replay } from "#modules/language/operation.js"
export type { Outside } from "#modules/language/outside.js"
export type { Read } from "#modules/language/read.js"
export type { RecordOf } from "#modules/language/types.js"
export type { Role, RoleMaker } from "#modules/language/role.js"
export type { Thing } from "#modules/language/thing.js"
