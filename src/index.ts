// The language: what you write in a plan.
export { app, on, onEach } from "./language/app.js"
export { thing } from "./language/thing.js"
export { record } from "./language/record.js"
export { machine } from "./language/machine.js"
export { create, fixed, operation } from "./language/operation.js"
export { read } from "./language/read.js"
export { error } from "./language/error.js"
export { event } from "./language/event.js"
export { role, system } from "./language/role.js"
export { outside } from "./language/outside.js"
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
} from "./language/fields.js"
export { days, hours, minutes, seconds } from "./language/time.js"
export type { Asking, AskingNew } from "./language/record.js"

// Running it: join a plan to a database and the code it still needs.
export { start } from "./run/start.js"
export type { Live } from "./run/start.js"
export { match } from "./run/answers.js"
export { noAnswer, refused, worked } from "./run/work.js"
export type { Ending, Work } from "./run/work.js"
export type { Client } from "./run/client.js"
export type { Actor } from "./language/role.js"

// Names TypeScript needs when it writes .d.ts files for a plan. You won't write these yourself.
export type { App, Link } from "./language/app.js"
export type { ErrorMaker, ErrorOf, Refusal } from "./language/error.js"
export type { EventOf } from "./language/event.js"
export type { Field } from "./language/fields.js"
export type { Fixed, Operation } from "./language/operation.js"
export type { Outside } from "./language/outside.js"
export type { Read } from "./language/read.js"
export type { RecordOf } from "./language/record.js"
export type { Role, RoleMaker } from "./language/role.js"
export type { Thing } from "./language/thing.js"
