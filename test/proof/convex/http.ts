import { httpActionGeneric, httpRouter } from "convex/server"
import type { Actor } from "typebound"
import { mcp } from "typebound/agents"
import { http } from "typebound/http"
import { live } from "./factory.ts"

const keys: Record<string, Actor> = {
  ada: { id: "ada", roles: ["manager"] },
  bo: { id: "bo", roles: ["reviewer"] },
}
function who(request: Request): Actor | null {
  const key = request.headers.get("authorization")?.replace("Bearer ", "") ?? ""
  if (!key) return null
  return keys[key] ?? { id: key, roles: ["worker"] }
}

const router = httpRouter()
router.route({
  path: "/mcp",
  method: "POST",
  handler: httpActionGeneric((ctx, request) => mcp(live(ctx), { who })(request)),
})
router.route({
  pathPrefix: "/",
  method: "POST",
  handler: httpActionGeneric((ctx, request) => http(live(ctx), { who })(request)),
})
export default router
