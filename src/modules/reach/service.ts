import { ok } from "#modules/result/service.js"
import type { Actor } from "#modules/language/role.js"
import type { Live } from "#modules/run/service.js"

/** Your own code decides who is asking. If it breaks, nobody gets in and the bug is reported. */
export async function whoAsks<C>(
  { engine }: Pick<Live<unknown>, "engine">,
  who: (ctx: C) => Actor | null | Promise<Actor | null>,
  ctx: C,
): Promise<Actor | null> {
  const actor = await ok(() => who(ctx))
  if (actor.ok) return actor.value
  engine.onBroken(actor.error, "working out who is asking")
  return null
}
