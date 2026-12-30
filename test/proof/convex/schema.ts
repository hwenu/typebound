import { defineSchema } from "convex/server"
import { tables } from "typebound/convex"
import { factory } from "../factory/factory.ts"

export default defineSchema(tables(factory))
