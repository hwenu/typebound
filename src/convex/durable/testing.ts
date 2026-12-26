import { makeFunctionReference } from "convex/server"
import type { Api } from "./types.js"
export { default as schema } from "./component/schema.js"
export { reportReasons } from "./report.js"

// convex-test locates the module root from this conventional server path.
export const modules = {
  "./_generated/server.js": () => import("./server.js"),
  "./history.js": () => import("./component/history.js"),
  "./errands.js": () => import("./component/errands.js"),
}

export const api: Api = {
  history: {
    add: makeFunctionReference("history:add"),
    find: makeFunctionReference("history:find"),
    list: makeFunctionReference("history:list"),
  },
  errands: {
    save: makeFunctionReference("errands:save"),
    get: makeFunctionReference("errands:get"),
    claim: makeFunctionReference("errands:claim"),
    end: makeFunctionReference("errands:end"),
    open: makeFunctionReference("errands:open"),
    page: makeFunctionReference("errands:page"),
  },
}
