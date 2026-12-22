import { describe, expect, it } from "vitest"
import { buildDaybook, daysBetween, monthKeys, shortDate, statusLine, type DaybookInput } from "./daybook"

const accounts = [
  { id: "bank", code: "1000", name: "Chequing", account_type: "asset" as const },
  { id: "ar", code: "1200", name: "Accounts receivable", account_type: "asset" as const },
  { id: "itc", code: "1400", name: "HST Receivable", account_type: "asset" as const },
  { id: "hst", code: "2200", name: "HST Payable", account_type: "liability" as const },
  { id: "sales", code: "4000", name: "Sales", account_type: "income" as const },
  { id: "soft", code: "6100", name: "Software", account_type: "expense" as const },
  { id: "rent", code: "6200", name: "Rent", account_type: "expense" as const },
]

// INV-0015: $400 + HST $52 sent on Dec 22 and paid the same day, plus a $100 + $13 software bill.
const entries = [
  { id: "e1", entry_number: "JE-0237", entry_date: "2026-12-22", memo: "Invoice INV-0015", lines: [
    { account_id: "ar", debit: 452, credit: 0 }, { account_id: "sales", debit: 0, credit: 400 }, { account_id: "hst", debit: 0, credit: 52 } ] },
  { id: "e2", entry_number: "JE-0238", entry_date: "2026-12-22", memo: "Payment on invoice INV-0015", lines: [
    { account_id: "bank", debit: 452, credit: 0 }, { account_id: "ar", debit: 0, credit: 452 } ] },
  { id: "e3", entry_number: "JE-0239", entry_date: "2026-12-10", memo: "Figma", lines: [
    { account_id: "soft", debit: 100, credit: 0 }, { account_id: "itc", debit: 13, credit: 0 }, { account_id: "bank", debit: 0, credit: 113 } ] },
  { id: "e4", entry_number: "JE-0240", entry_date: "2026-12-12", memo: "Move to savings", lines: [
    { account_id: "bank", debit: 0, credit: 500 }, { account_id: "sav", debit: 500, credit: 0 } ] },
]

const base: DaybookInput = {
  today: "2026-12-22",
  accounts,
  bank: [
    { id: "b1", name: "Chequing", mask: "4418", type: "depository", subtype: "checking", current_balance: 41337.32, ledger_account_id: "bank" },
    { id: "b2", name: "Savings", mask: "1100", type: "depository", subtype: "savings", current_balance: 6878.28, ledger_account_id: "sav" },
    { id: "b3", name: "Visa", mask: "9", type: "credit", subtype: "credit card", current_balance: 1240.18, ledger_account_id: null },
  ],
  invoices: [
    { id: "i1", invoice_number: "INV-0001", customer_id: "c1", status: "sent", due_date: "2026-12-10", total: 1000, overdue: true },
    { id: "i2", invoice_number: "INV-0002", customer_id: "c2", status: "sent", due_date: "2027-01-05", total: 500, overdue: false },
    { id: "i3", invoice_number: "INV-0003", customer_id: "c1", status: "paid", due_date: "2026-11-01", total: 300, overdue: false },
    { id: "i4", invoice_number: "INV-0004", customer_id: null, status: "draft", due_date: null, total: 80, overdue: false },
    { id: "i5", invoice_number: "INV-0005", customer_id: null, status: "void", due_date: null, total: 999, overdue: false },
  ],
  payments: [{ invoice_id: "i1", amount: 250 }],
  customers: { c1: "Sharon Sunil", c2: "Keval" },
  expenses: [
    { id: "x1", vendor_name: "Rogers", document_date: "2026-12-05", total: 182.4 },
    { id: "x2", vendor_name: null, document_date: null, total: 20 },
  ],
  entries,
  pendingCount: 28,
  questions: [],
}

describe("buildDaybook", () => {
  const d = buildDaybook(base)

  it("adds up bank balances, cash only for cash in bank", () => {
    expect(d.cashInBank).toBe(4133732 + 687828)
    expect(d.bank.map((b) => b.kind)).toEqual(["cash", "cash", "credit"])
  })

  it("counts what customers still owe, after part payments", () => {
    expect(d.receivable.cents).toBe(75000 + 50000)
    expect(d.receivable.overdueCents).toBe(75000)
    expect(d.receivable.notDueCents).toBe(50000)
    expect(d.receivable.count).toBe(2)
    expect(d.receivable.overdueCount).toBe(1)
  })

  it("counts invoices by status and ignores void", () => {
    expect(d.invoiceStatus).toEqual({ paid: 1, sent: 1, overdue: 1, draft: 1, total: 4 })
  })

  it("adds up unpaid bills", () => {
    expect(d.payable).toEqual({ cents: 18240 + 2000, count: 2 })
  })

  it("lists overdue invoices first, then bills, with plain words", () => {
    expect(d.list[0].label).toBe("Collect from Sharon Sunil")
    expect(d.list[0].sub).toBe("Overdue since 12 days")
    expect(d.list[0].tone).toBe("late")
    expect(d.list[1].label).toBe("Collect from Keval")
    expect(d.list[2].label).toBe("Pay Rogers")
    expect(d.list[3].label).toBe("Pay a vendor")
  })

  it("works out profit this year from posted entries only", () => {
    expect(d.business.year.now.earned).toBe(40000)
    expect(d.business.year.now.spent).toBe(10000)
    expect(d.business.year.now.profit).toBe(30000)
    expect(d.business.year.before).toEqual({ earned: 0, spent: 0, profit: 0 })
  })

  it("shows where money went this month", () => {
    expect(d.where).toEqual([{ name: "Software", cents: 10000 }])
    expect(d.whereTotal).toBe(10000)
  })

  it("works out GST/HST for the quarter: collected minus paid", () => {
    expect(d.gst).toEqual({ collected: 5200, paid: 1300, toRemit: 3900, label: "Oct to Dec" })
  })

  it("uses bank accounts for cash flow and skips moves between own accounts", () => {
    expect(d.cashBasis).toBe("bank")
    const dec = d.months[5]
    expect(dec.label).toBe("Dec")
    expect(dec.cashIn).toBe(45200)
    expect(dec.cashOut).toBe(11300)
  })

  it("falls back to income and expenses when no bank account is linked to the books", () => {
    const b = buildDaybook({ ...base, bank: [] })
    expect(b.cashBasis).toBe("books")
    expect(b.months[5].cashIn).toBe(40000)
    expect(b.months[5].cashOut).toBe(10000)
    expect(b.hasBank).toBe(false)
  })

  it("lists the newest entries first with their size", () => {
    expect(d.latest[0].cents).toBe(45200)
    expect(d.latest.length).toBe(4)
    expect(d.latest[3].label).toBe("Figma")
  })

  it("is empty and calm with no data at all", () => {
    const e = buildDaybook({ ...base, accounts: [], bank: [], invoices: [], payments: [], expenses: [], entries: [], pendingCount: 0 })
    expect(e.receivable.cents).toBe(0)
    expect(e.gst).toBeNull()
    expect(e.list).toEqual([])
    expect(e.where).toEqual([])
    expect(e.months.every((m) => m.income === 0)).toBe(true)
  })
})

describe("helpers", () => {
  it("says how many bank rows are waiting", () => {
    expect(statusLine(0)).toBe("Everything is posted")
    expect(statusLine(1)).toBe("Everything is posted except 1 bank row")
    expect(statusLine(28)).toBe("Everything is posted except 28 bank rows")
  })
  it("month keys roll over the year", () => {
    expect(monthKeys("2026-02-10", 4)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"])
  })
  it("dates", () => {
    expect(shortDate("2026-12-05")).toBe("Dec 5")
    expect(daysBetween("2026-12-10", "2026-12-22")).toBe(12)
  })
})
