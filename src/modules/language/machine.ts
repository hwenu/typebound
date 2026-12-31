/** For each state, the moves you can make from it and where each one leads. `new` is before it exists. */
export type Arrows = { readonly new: Moves } & { readonly [state: string]: Moves }
type Moves = { readonly [move: string]: string }

export type StateOf<A> = Exclude<keyof A, "new"> & string
export type MoveOf<A> = { [S in keyof A]: keyof A[S] }[keyof A] & string
export type NewMoveOf<A> = A extends { readonly new: infer M } ? keyof M & string : never

type LeadsSomewhere<A> = { readonly [S in keyof A]: { readonly [M in keyof A[S]]: StateOf<A> } }

export function machine<const A extends Arrows>(arrows: A & LeadsSomewhere<A>): A {
  return arrows
}
