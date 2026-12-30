/** One saved thing. `id` is always there. */
export type Row = { readonly id: string; readonly [field: string]: unknown }
export type Search = {
  /** Every one of these has to be equal. A list means any of them. */
  readonly match: { readonly [field: string]: unknown }
  /** Only rows where this number is not later than the limit. */
  readonly until?: readonly [field: string, limit: number]
  /** Sort by this number. Ties are broken by id. */
  readonly order: readonly [field: string, direction: "oldest" | "newest"]
  readonly limit: number
}

/** What Typebound needs from a database. Six lines, so any database with transactions can do it. */
export type Transaction = {
  readonly get: (table: string, id: string) => Promise<Row | null>
  readonly find: (table: string, search: Search) => Promise<readonly Row[]>
  readonly put: (table: string, row: Row) => Promise<void>
  readonly remove: (table: string, id: string) => Promise<void>
}
export type Store = {
  /** Run the work alone, then save all of it. If it throws, save none of it. */
  readonly transaction: <T>(work: (tx: Transaction) => Promise<T>) => Promise<T>
}

/** Where Typebound keeps who did what, and what still has to happen. */
export const historyTable = "typeboundHistory"
export const laterTable = "typeboundLater"

export function matches(row: Row, search: Pick<Search, "match" | "until">): boolean {
  const { match, until } = search
  const equal = Object.entries(match).every(([field, wanted]) =>
    Array.isArray(wanted) ? wanted.includes(row[field]) : row[field] === wanted,
  )
  return equal && (!until || Number(row[until[0]]) <= until[1])
}

export function ordered(rows: readonly Row[], { order: [field, direction] }: Pick<Search, "order">): Row[] {
  const sign = direction === "oldest" ? 1 : -1
  return [...rows].sort((a, b) => sign * (Number(a[field]) - Number(b[field]) || (a.id < b.id ? -1 : 1)))
}
