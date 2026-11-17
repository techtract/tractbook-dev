import { describe, expect, it } from "vitest"
import { accountsToCsv, emptyLine, entryProblem, entryTotals, isDebitNormal, naturalBalance, toCents, withRunningBalance } from "./ledger"

const line = (accountId: string, debit = "", credit = "") => ({ ...emptyLine(), accountId, debit, credit })

describe("ledger helpers", () => {
  it("converts to cents without float drift", () => {
    expect(toCents(0.1) + toCents(0.2)).toBe(30)
    expect(toCents("19.99")).toBe(1999)
    expect(toCents("abc")).toBe(0)
  })

  it("knows which accounts grow with debits", () => {
    expect(isDebitNormal("asset")).toBe(true)
    expect(isDebitNormal("expense")).toBe(true)
    expect(isDebitNormal("income")).toBe(false)
    expect(isDebitNormal("liability")).toBe(false)
  })

  it("gives natural-direction balances", () => {
    expect(naturalBalance("asset", 100, 40)).toBe(6000)
    expect(naturalBalance("income", 0, 250.5)).toBe(25050)
    expect(naturalBalance("liability", 10, 0)).toBe(-1000)
  })

  it("checks that an entry balances", () => {
    expect(entryTotals([line("a", "10.10"), line("b", "", "10.10")]).balanced).toBe(true)
    const off = entryTotals([line("a", "10"), line("b", "", "9.99")])
    expect(off.balanced).toBe(false)
    expect(off.difference).toBe(1)
    expect(entryTotals([line("a"), line("b")]).balanced).toBe(false)
  })

  it("explains what is wrong with an entry", () => {
    expect(entryProblem([line("a", "5"), line("b", "", "5")], "")).toMatch(/date/i)
    expect(entryProblem([line("a", "5")], "2026-01-01")).toMatch(/two lines/i)
    expect(entryProblem([line("", "5"), line("b", "", "5")], "2026-01-01")).toMatch(/account/i)
    expect(entryProblem([{ ...line("a", "5", "5") }, line("b", "", "5")], "2026-01-01")).toMatch(/not both/i)
    expect(entryProblem([line("a", "5"), line("b", "", "5")], "2026-01-01")).toBeNull()
  })

  it("builds a running balance", () => {
    const rows = withRunningBalance("asset", 10000, [
      { id: "1", date: "2026-01-01", entryNumber: "JE-0001", memo: null, debit: 50, credit: 0 },
      { id: "2", date: "2026-01-02", entryNumber: "JE-0002", memo: null, debit: 0, credit: 20.25 },
    ])
    expect(rows.map((r) => r.balance)).toEqual([15000, 12975])
  })

  it("writes CSV with quoting", () => {
    const csv = accountsToCsv([{ code: "6020", name: 'Software, "SaaS"', type: "expense", tag: null, balance: 12345, active: true }])
    expect(csv.split("\n")[1]).toBe('6020,"Software, ""SaaS""",expense,,123.45,Yes')
  })
})
