import { describe, expect, it } from "vitest"
import { buildBalanceSheet, buildPnl, buildTrialBalance, type PostedLine, type ReportAccount } from "./reports"

const accounts: ReportAccount[] = [
  { id: "bank", code: "1010", name: "Chequing", account_type: "asset" },
  { id: "cap", code: "3010", name: "Owner's Capital", account_type: "equity" },
  { id: "rev", code: "4010", name: "Service Revenue", account_type: "income" },
  { id: "cogs", code: "5010", name: "COGS", account_type: "cogs" },
  { id: "sw", code: "6020", name: "Software", account_type: "expense" },
]

const L = (accountId: string, date: string, debit: number, credit: number): PostedLine => ({ accountId, date, debit, credit })

// Capital 5000 in, revenue 1000 in cash, COGS 200 and software 100 paid from the bank.
const lines: PostedLine[] = [
  L("bank", "2026-01-05", 5000, 0), L("cap", "2026-01-05", 0, 5000),
  L("bank", "2026-02-01", 1000, 0), L("rev", "2026-02-01", 0, 1000),
  L("cogs", "2026-02-10", 200, 0), L("bank", "2026-02-10", 0, 200),
  L("sw", "2026-03-01", 100, 0), L("bank", "2026-03-01", 0, 100),
]

describe("reports", () => {
  it("profit and loss", () => {
    const p = buildPnl(accounts, lines, "2026-01-01", "2026-12-31")
    expect(p.totalIncome).toBe(100000)
    expect(p.grossProfit).toBe(80000)
    expect(p.netProfit).toBe(70000)
  })

  it("respects the date range", () => {
    const p = buildPnl(accounts, lines, "2026-03-01", "2026-03-31")
    expect(p.totalIncome).toBe(0)
    expect(p.netProfit).toBe(-10000)
  })

  it("balance sheet balances, with current earnings in equity", () => {
    const b = buildBalanceSheet(accounts, lines, "2026-12-31")
    expect(b.totalAssets).toBe(570000)
    expect(b.earnings).toBe(70000)
    expect(b.totalEquity).toBe(570000)
    expect(b.balanced).toBe(true)
  })

  it("balance sheet ignores later dates", () => {
    const b = buildBalanceSheet(accounts, lines, "2026-01-31")
    expect(b.totalAssets).toBe(500000)
    expect(b.balanced).toBe(true)
  })

  it("trial balance debits equal credits", () => {
    const t = buildTrialBalance(accounts, lines, "2026-12-31")
    expect(t.debit).toBe(t.credit)
    expect(t.balanced).toBe(true)
    expect(t.rows.find((r) => r.id === "bank")?.debit).toBe(570000)
  })
})
