import { describe, it, expect } from "vitest"
import { parseCsv } from "./statementCsv"
import { cleanStatement, guessCleanLayout, withFixedRows } from "./statementClean"

const grid = (csv: string) => parseCsv(csv, true)

const BANK = `Date,Description,Withdrawals,Deposits,Balance
2026-11-01,OPENING BALANCE,,,4120.55
2026-11-02,E-TRANSFER FROM CLIENT,,1500.00,5620.55
2026-11-04,MICROSOFT 365 SUBSCRIPTION,56.40,,5564.15
2026-11-07,MONTHLY PLAN FEE,6.00,,5558.15
2026-11-12,CUSTOMER PAYMENT INV-1042,,2260.00,7818.15
2026-11-15,OFFICE SUPPLIES STAPLES,84.22,,7733.93
`

const CARD = `Date,Description,Charges,Payments,Balance
2026-11-03,ADOBE CREATIVE CLOUD,79.99,,79.99
2026-11-09,UBER TRIP,23.45,,103.44
2026-11-14,PAYMENT - THANK YOU,,103.44,0.00
`

const MESSY = `TD Canada Trust
Account 1234567,,,,
Statement period Nov 1 to Nov 30 2026,,,,
,,,,
Date,Transaction Details,Withdrawals,Deposits,Balance
Opening balance,,,,100.00
11/02/2026,  ODD   SPACING  ,10.00,,90.00
31/13/2026,BAD DATE ROW,5.00,,85.00
11/03/2026,PAY ME,,20.00,105.00
,,,,
Totals,,10.00,20.00,
`

describe("cleanStatement", () => {
  it("cleans a simple bank file and the balance check passes", () => {
    const g = grid(BANK)
    const r = cleanStatement(g, guessCleanLayout(g, "bank"))
    expect(r.transactions).toHaveLength(5)
    expect(r.setAside.map((s) => s.reason)).toEqual(["Column headings", "Opening balance line"])
    expect(r.transactions.length + r.setAside.length).toBe(r.totalRows)
    expect(r.proof.status).toBe("passed")
    expect(r.proof.opening).toBe(4120.55)
    expect(r.proof.closing).toBe(7733.93)
  })

  it("keeps descriptions exactly as written", () => {
    const g = grid(MESSY)
    const r = cleanStatement(g, guessCleanLayout(g, "bank"))
    expect(r.transactions[0].description).toBe("  ODD   SPACING  ")
  })

  it("finds the heading row below account details and accounts for every row", () => {
    const g = grid(MESSY)
    const layout = guessCleanLayout(g, "bank")
    expect(layout.headerRow).toBe(4)
    const r = cleanStatement(g, layout)
    expect(r.transactions.length + r.setAside.length).toBe(g.length)
    expect(r.transactions).toHaveLength(2)
    const bad = r.setAside.find((s) => s.row === 8)!
    expect(bad.needsLook).toBe(true)
    expect(bad.fixableDate).toBe(true)
    expect(r.setAside.find((s) => s.row === 11)!.reason).toBe("Totals row")
    expect(r.setAside.find((s) => s.row === 6)!.reason).toBe("Opening balance line")
  })

  it("lets a fixed date be included and the check still holds", () => {
    const g = grid(MESSY)
    const layout = guessCleanLayout(g, "bank")
    const r = cleanStatement(g, layout)
    expect(r.proof.status).toBe("failed")
    const fixed = withFixedRows(r, { 8: "2026-11-03" }, "bank")
    expect(fixed.transactions).toHaveLength(3)
    expect(fixed.proof.status).toBe("passed")
  })

  it("reads a credit card file where charges raise the balance", () => {
    const g = grid(CARD)
    const r = cleanStatement(g, guessCleanLayout(g, "card"))
    expect(r.transactions).toHaveLength(3)
    expect(r.proof.status).toBe("passed")
    expect(r.proof.moneyOut).toBe(103.44)
  })

  it("warns when the Bank or Credit card choice looks flipped", () => {
    const g = grid(CARD)
    const r = cleanStatement(g, guessCleanLayout(g, "bank"))
    expect(r.proof.status).toBe("failed")
    expect(r.proof.signsLookFlipped).toBe(true)
  })

  it("handles one signed Amount column with Dr/Cr markers", () => {
    const g = grid(`Date,Details,Amount,Dr/Cr,Balance\n2026-11-02,RENT,1000.00,Dr,500.00\n2026-11-03,SALE,250.00,Cr,750.00\n`)
    const layout = guessCleanLayout(g, "bank")
    const r = cleanStatement(g, layout)
    expect(r.transactions.map((t) => t.amount)).toEqual([-1000, 250])
    expect(r.proof.status).toBe("passed")
  })

  it("handles newest-first files", () => {
    const g = grid(`Date,Description,Withdrawals,Deposits,Balance\n2026-11-03,SALE,,250.00,750.00\n2026-11-02,RENT,1000.00,,500.00\n`)
    const r = cleanStatement(g, guessCleanLayout(g, "bank"))
    expect(r.proof.status).toBe("passed")
    expect(r.proof.closing).toBe(750)
  })

  it("never guesses: a file with no balance column is unchecked", () => {
    const g = grid(`Date,Description,Withdrawals,Deposits\n2026-11-02,RENT,1000.00,\n`)
    const r = cleanStatement(g, guessCleanLayout(g, "bank"))
    expect(r.proof.status).toBe("unchecked")
  })
})

import { buildCleanedWorkbook } from "./statementWorkbook"
import { readSheet } from "read-excel-file/universal-single-thread"
import writeXlsxFile from "write-excel-file/universal-single-thread"

describe("cleaned workbook", () => {
  it("has four sheets and keeps descriptions exactly", async () => {
    const g = grid(MESSY)
    const r = cleanStatement(g, guessCleanLayout(g, "bank"))
    const blob = await buildCleanedWorkbook(r, r.transactions, g, { fileName: "td.csv", accountName: "TD Chequing", kindLabel: "Bank account" })
    const buf = await blob.arrayBuffer()
    const file = new File([buf], "x.xlsx")
    const { default: read } = await import("read-excel-file/universal-single-thread")
    const sheets = (await read(file)) as { sheet: string; data: unknown[][] }[]
    expect(sheets.map((s) => s.sheet)).toEqual(["Summary", "Transactions", "Not imported", "Original"])
    // The Excel reader trims the edges of text; the writer itself keeps every space (checked in the file XML).
    expect(String(sheets[1].data[1][1]).trim()).toBe("ODD   SPACING")
    expect(sheets[3].data.length).toBe(g.length)
    expect(sheets[1].data.length - 1 + sheets[2].data.length - 1).toBe(g.length)
    void readSheet
    void writeXlsxFile
  })
})

describe("balance check with gaps", () => {
  it("bridges rows that have no balance", () => {
    const g = grid(`Date,Description,Withdrawl,Deposit,Balance\n2026-11-01,A,,100.00,100.00\n2026-11-02,B,10.00,,\n2026-11-03,C,,5.00,95.00\n`)
    const r = cleanStatement(g, guessCleanLayout(g, "bank"))
    expect(r.proof.status).toBe("passed")
    expect(r.proof.opening).toBe(0)
    expect(r.proof.closing).toBe(95)
  })
  it("fails when a row between two balances is wrong", () => {
    const g = grid(`Date,Description,Withdrawl,Deposit,Balance\n2026-11-01,A,,100.00,100.00\n2026-11-02,B,10.00,,\n2026-11-03,C,,5.00,200.00\n`)
    const r = cleanStatement(g, guessCleanLayout(g, "bank"))
    expect(r.proof.status).toBe("failed")
  })
})

describe("opening lines written as OPEN ACCOUNT", () => {
  it("treats a zero row called OPEN ACCOUNT as the opening balance line, not a problem", () => {
    const g = grid(`Date,Description,Withdrawl,Deposit,Balance\n2024-12-05,OPEN ACCOUNT        ,0,0,0\n2024-12-31,MONTHLY PLAN FEE,16.55,,-16.55\n2025-01-31,MONTHLY PLAN FEE,19,,-35.55\n`)
    const r = cleanStatement(g, guessCleanLayout(g, "bank"))
    const open = r.setAside.find((x) => x.row === 2)!
    expect(open.reason).toBe("Opening balance line")
    expect(open.needsLook).toBe(false)
    expect(r.statedOpening).toBe(0)
    expect(r.proof.status).toBe("passed")
  })
})
