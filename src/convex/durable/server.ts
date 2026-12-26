import {
  mutationGeneric,
  queryGeneric,
  type DataModelFromSchemaDefinition,
  type QueryBuilder,
  type MutationBuilder,
} from "convex/server"
import type schema from "./component/schema.js"

type Model = DataModelFromSchemaDefinition<typeof schema>
export const query: QueryBuilder<Model, "public"> = queryGeneric
export const mutation: MutationBuilder<Model, "public"> = mutationGeneric
