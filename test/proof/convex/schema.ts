import { defineSchema } from "convex/server"
import { tables } from "typebound/convex"
import { factory } from "../factory/app.ts"

export default defineSchema(tables(factory))
