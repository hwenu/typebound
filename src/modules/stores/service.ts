import type { Row, Search } from "./types.js"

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
