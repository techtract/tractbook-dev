import { describe, expect, it } from "vitest"
import { type Sort, inDateRange, nextSort, sortRows } from "./listTools"

const rows = [
  { d: "2026-03-05", n: "INV-0010", c: "beta", a: 50 },
  { d: "2025-12-31", n: "INV-0002", c: "Alpha", a: 500 },
  { d: "2026-01-01", n: "INV-0009", c: "Gamma", a: 5 },
]
const get = {
  date: (r: (typeof rows)[number]) => r.d,
  number: (r: (typeof rows)[number]) => r.n,
  customer: (r: (typeof rows)[number]) => r.c,
  amount: (r: (typeof rows)[number]) => r.a,
}
const numbers = (sort: Sort) => sortRows(rows, sort, get).map((r) => r.n)

describe("custom date range", () => {
  const within = (day: string, from: string, to: string) => inDateRange(day, "custom", new Date(), { from, to })

  it("includes both ends", () => {
    expect(within("2025-01-01", "2025-01-01", "2025-12-31")).toBe(true)
    expect(within("2025-12-31", "2025-01-01", "2025-12-31")).toBe(true)
    expect(within("2026-01-01", "2025-01-01", "2025-12-31")).toBe(false)
  })

  it("treats an empty end as no limit", () => {
    expect(within("2020-06-01", "", "2025-12-31")).toBe(true)
    expect(within("2030-06-01", "2026-01-01", "")).toBe(true)
    expect(within("2025-06-01", "2026-01-01", "")).toBe(false)
  })
})

describe("sorting", () => {
  it("sorts each column both ways", () => {
    expect(numbers({ key: "date", dir: "asc" })).toEqual(["INV-0002", "INV-0009", "INV-0010"])
    expect(numbers({ key: "number", dir: "desc" })).toEqual(["INV-0010", "INV-0009", "INV-0002"])
    expect(numbers({ key: "customer", dir: "asc" })).toEqual(["INV-0002", "INV-0010", "INV-0009"])
    expect(numbers({ key: "amount", dir: "desc" })).toEqual(["INV-0002", "INV-0010", "INV-0009"])
  })

  it("keeps the loaded order for latest created and does not change the input", () => {
    expect(numbers({ key: "added", dir: "desc" })).toEqual(["INV-0010", "INV-0002", "INV-0009"])
    numbers({ key: "amount", dir: "asc" })
    expect(rows[0].n).toBe("INV-0010")
  })

  it("reverses when the same heading is clicked again", () => {
    expect(nextSort({ key: "added", dir: "desc" }, "amount")).toEqual({ key: "amount", dir: "desc" })
    expect(nextSort({ key: "amount", dir: "desc" }, "amount")).toEqual({ key: "amount", dir: "asc" })
    expect(nextSort({ key: "amount", dir: "asc" }, "customer")).toEqual({ key: "customer", dir: "asc" })
  })
})
