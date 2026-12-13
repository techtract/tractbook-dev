// Filtering and sorting for lists of bank transactions. No database access, it only works on rows already loaded.
// Amounts are signed: money in is positive, money out is negative.

export interface TxnLike {
  source_row?: number | null
  posted_date: string
  name: string
  amount: number
}

export interface TxnFilter {
  q: string
  direction: "all" | "in" | "out"
  from: string // YYYY-MM-DD, "" means no limit
  to: string
  min: string // as typed; compared with the size of the amount, in or out
  max: string
}

export const NO_FILTER: TxnFilter = { q: "", direction: "all", from: "", to: "", min: "", max: "" }

export type TxnSortKey = "row" | "date" | "description" | "out" | "in"
export type TxnSort = { key: TxnSortKey; dir: "asc" | "desc" }

const limit = (typed: string): number | null => {
  const clean = typed.replace(/[$,\s]/g, "")
  if (clean === "") return null
  const n = Number(clean)
  return Number.isFinite(n) ? Math.abs(n) : null
}

export const isFiltered = (f: TxnFilter) => (Object.keys(NO_FILTER) as (keyof TxnFilter)[]).some((k) => f[k] !== NO_FILTER[k])

export function filterTxns<T extends TxnLike>(rows: T[], f: TxnFilter): T[] {
  const q = f.q.trim().toLowerCase()
  const min = limit(f.min)
  const max = limit(f.max)
  return rows.filter((r) => {
    const amount = Number(r.amount)
    const size = Math.abs(amount)
    const day = r.posted_date.slice(0, 10)
    if (f.direction === "in" && amount <= 0) return false
    if (f.direction === "out" && amount >= 0) return false
    if (f.from && day < f.from) return false
    if (f.to && day > f.to) return false
    if (min !== null && size < min) return false
    if (max !== null && size > max) return false
    return !q || r.name.toLowerCase().includes(q) || size.toFixed(2).includes(q)
  })
}

/** Returns a new array. Rows with nothing in the sorted column stay at the bottom either way. */
export function sortTxns<T extends TxnLike>(rows: T[], sort: TxnSort): T[] {
  const sign = sort.dir === "asc" ? 1 : -1
  const value = (r: T): number | string | null => {
    const amount = Number(r.amount)
    if (sort.key === "row") return r.source_row ?? null
    if (sort.key === "date") return r.posted_date
    if (sort.key === "description") return r.name
    if (sort.key === "out") return amount < 0 ? -amount : null
    return amount > 0 ? amount : null
  }
  return [...rows].sort((a, b) => {
    const x = value(a)
    const y = value(b)
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
    if (typeof x === "number" && typeof y === "number") return sign * (x - y)
    return sign * String(x).localeCompare(String(y), "en", { numeric: true, sensitivity: "base" })
  })
}
