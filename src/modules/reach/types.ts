import type { Actor } from "#modules/language/role.js"

export type Who = (request: Request) => Actor | null | Promise<Actor | null>
