import { defineApp } from "convex/server"
import durable from "typebound/convex/durable/convex.config"

const app = defineApp()
app.use(durable, { name: "ledger" })
export default app
