import type { Answer, AnyError } from "typebound/client"
import { ask, askAsync, failure } from "./types/app.js"

const sent = { name: "run.queue" }
ask(sent) satisfies Promise<Answer>
askAsync(sent) satisfies Promise<Answer>
failure(sent) satisfies Promise<AnyError | undefined>
