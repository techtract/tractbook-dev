import { describe, expect, it } from "vitest"
import { NO_FILTER, filterTxns, isFiltered, sortTxns } from "./txnFilters"

const rows = [
  { source_row: 2, posted_date: "2026-11-05", name: "MICROSOFT", amount: -56.4 },
  { source_row: 3, posted_date: "2026-11-05", name: "CASH BACK CREDIT", amount: 42.88 },
  { source_row: 4, posted_date: "2026-11-02", name: "PAYMENT - THANK YOU", amount: 180.35 },
  { source_row: 5, posted_date: "2025-10-30", name: "HOSTINGER", amount: -1116.53 },
]
const ids = (list: typeof rows) => list.map((r) => r.source_row)

describe("filterTxns", () => {
  it("filters by direction, dates and size of the amount", () => {
    expect(ids(filterTxns(rows, { ...NO_FILTER, direction: "out" }))).toEqual([2, 5])
    expect(ids(filterTxns(rows, { ...NO_FILTER, from: "2026-11-02", to: "2026-11-02" }))).toEqual([4])
    expect(ids(filterTxns(rows, { ...NO_FILTER, min: "50", max: "1,000" }))).toEqual([2, 4])
  })

  it("searches the description and the amount, and ignores a half-typed limit", () => {
    expect(ids(filterTxns(rows, { ...NO_FILTER, q: "thank" }))).toEqual([4])
    expect(ids(filterTxns(rows, { ...NO_FILTER, q: "56.40" }))).toEqual([2])
    expect(ids(filterTxns(rows, { ...NO_FILTER, min: "-" }))).toEqual([2, 3, 4, 5])
  })

  it("knows when nothing is filtered", () => {
    expect(isFiltered(NO_FILTER)).toBe(false)
    expect(isFiltered({ ...NO_FILTER, direction: "in" })).toBe(true)
  })
})

describe("sortTxns", () => {
  it("sorts both ways and keeps empty cells at the bottom", () => {
    expect(ids(sortTxns(rows, { key: "out", dir: "desc" }))).toEqual([5, 2, 3, 4])
    expect(ids(sortTxns(rows, { key: "out", dir: "asc" }))).toEqual([2, 5, 3, 4])
    expect(ids(sortTxns(rows, { key: "date", dir: "asc" }))).toEqual([5, 4, 2, 3])
    expect(ids(rows)).toEqual([2, 3, 4, 5])
  })
})
