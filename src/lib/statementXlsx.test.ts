import { describe, it, expect } from "vitest"
import writeXlsxFile from "write-excel-file/universal-single-thread"
import { readStatementFile, StatementFileError } from "./statementFile"
import { cleanStatement, guessCleanLayout } from "./statementClean"

// A realistic Excel statement: account details on top, real date cells, numbers as numbers, a totals line.
async function makeXlsx(): Promise<File> {
  const d = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day))
  const blob = await writeXlsxFile([
    [{ value: "TD Canada Trust" }],
    [{ value: "Statement period: Nov 1 to Nov 30, 2026" }],
    [],
    [{ value: "Date" }, { value: "Transaction Details" }, { value: "Withdrawals" }, { value: "Deposits" }, { value: "Balance" }],
    [{ value: d(2026, 11, 2), type: Date, format: "mm/dd/yyyy" }, { value: "E-TRANSFER FROM CLIENT" }, null, { value: 1500, type: Number }, { value: 5620.55, type: Number }],
    [{ value: d(2026, 11, 4), type: Date, format: "mm/dd/yyyy" }, { value: "MICROSOFT 365" }, { value: 56.4, type: Number }, null, { value: 5564.15, type: Number }],
    [{ value: "Totals" }, null, { value: 56.4, type: Number }, { value: 1500, type: Number }, null],
  ] as never).toBlob()
  return new File([await blob.arrayBuffer()], "td.xlsx")
}

describe("Excel statements", () => {
  it("reads an .xlsx file and cleans it", async () => {
    const grid = await readStatementFile(await makeXlsx())
    const layout = guessCleanLayout(grid, "bank")
    expect(layout.headerRow).toBe(3)
    const r = cleanStatement(grid, layout)
    expect(r.transactions.map((t) => [t.date, t.description, t.amount])).toEqual([
      ["2026-11-02", "E-TRANSFER FROM CLIENT", 1500],
      ["2026-11-04", "MICROSOFT 365", -56.4],
    ])
    expect(r.transactions.length + r.setAside.length).toBe(r.totalRows)
    expect(r.proof.status).toBe("passed")
  })

  it("explains PDFs and old .xls files instead of guessing", async () => {
    await expect(readStatementFile(new File(["x"], "a.pdf", { type: "application/pdf" }))).rejects.toMatchObject({ kind: "pdf" })
    await expect(readStatementFile(new File(["x"], "a.xls"))).rejects.toBeInstanceOf(StatementFileError)
  })
})

import { readStatementSheets } from "./statementFile"

describe("workbooks with several sheets", () => {
  it("reads every sheet so a Summary tab does not hide the real statement", async () => {
    const blob = await writeXlsxFile([
      { sheet: "Summary", data: [[{ value: "Totals by category" }, { value: "Total Deposits" }], [{ value: "Monthly Fee" }, { value: 395.55, type: Number }]] },
      {
        sheet: "Checking",
        data: [
          [{ value: "Date" }, { value: "Description" }, { value: "Withdrawl" }, { value: "Deposit" }, { value: "Balance" }],
          [{ value: new Date(Date.UTC(2026, 10, 2)), type: Date, format: "mm/dd/yyyy" }, { value: "E-TRANSFER" }, null, { value: 100, type: Number }, { value: 100, type: Number }],
          [{ value: new Date(Date.UTC(2026, 10, 3)), type: Date, format: "mm/dd/yyyy" }, { value: "FEE" }, { value: 6, type: Number }, null, { value: 94, type: Number }],
        ],
      },
    ] as never).toBlob()
    const sheets = await readStatementSheets(new File([await blob.arrayBuffer()], "bank.xlsx"))
    expect(sheets.map((s) => s.name)).toEqual(["Summary", "Checking"])
    const counts = sheets.map((s) => cleanStatement(s.grid, guessCleanLayout(s.grid, "bank")).transactions.length)
    expect(counts).toEqual([0, 2])
  })
})
