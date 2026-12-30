import type { Actor } from "../language/role.js"
import type { Live } from "../run/start.js"

export type Who = (request: Request) => Actor | null | Promise<Actor | null>

/** Your own code decides who is asking. If it breaks, nobody gets in and the bug is reported. */
export async function whoAsks(
  { engine }: Pick<Live<unknown>, "engine">,
  who: Who,
  request: Request,
): Promise<Actor | null> {
  try {
    return await who(request)
  } catch (error) {
    engine.onBroken(error, "working out who is asking")
    return null
  }
}
