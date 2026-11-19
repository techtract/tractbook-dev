import { describe, expect, it } from "vitest"
import { buildRows, guessDateFormat, guessLayout, parseAmount, parseCsv, parseDate } from "./statementCsv"

describe("parseCsv", () => {
  it("reads quoted cells, escaped quotes and CRLF", () => {
    const rows = parseCsv('Date,Description,Amount\r\n2026-11-02,"ACME, INC ""HQ""",-5.25\r\n')
    expect(rows).toEqual([
      ["Date", "Description", "Amount"],
      ["2026-11-02", 'ACME, INC "HQ"', "-5.25"],
    ])
  })

  it("handles a BOM, semicolons and blank lines", () => {
    const rows = parseCsv("﻿Date;Description;Amount\n\n2026-11-02;Coffee;-4.10\n")
    expect(rows).toEqual([
      ["Date", "Description", "Amount"],
      ["2026-11-02", "Coffee", "-4.10"],
    ])
  })
})

describe("parseDate", () => {
  it("reads the three formats and rejects impossible dates", () => {
    expect(parseDate("2026-11-05", "mdy")).toBe("2026-11-05")
    expect(parseDate("11/05/2026", "mdy")).toBe("2026-11-05")
    expect(parseDate("05/11/2026", "dmy")).toBe("2026-11-05")
    expect(parseDate("02/30/2026", "mdy")).toBeNull()
    expect(parseDate("13/45/2026", "mdy")).toBeNull()
    expect(parseDate("hello", "mdy")).toBeNull()
  })

  it("guesses the format from the whole column", () => {
    expect(guessDateFormat(["11/05/2026", "11/06/2026"])).toBe("mdy")
    expect(guessDateFormat(["05/11/2026", "25/11/2026"])).toBe("dmy")
    expect(guessDateFormat(["2026-11-05"])).toBe("ymd")
  })
})

describe("parseAmount", () => {
  it("handles dollar signs, commas, brackets and trailing minus", () => {
    expect(parseAmount("$1,234.56")).toBe(1234.56)
    expect(parseAmount("(12.30)")).toBe(-12.3)
    expect(parseAmount("12.30-")).toBe(-12.3)
    expect(parseAmount("-0.10")).toBe(-0.1)
  })

  it("returns null for blanks and text", () => {
    expect(parseAmount("")).toBeNull()
    expect(parseAmount("  ")).toBeNull()
    expect(parseAmount("abc")).toBeNull()
  })
})

describe("TD layout with no header (Date, Description, Withdrawals, Deposits, Balance)", () => {
  const csv = [
    "11/02/2026,E-TRANSFER RECEIVED ACME,,1500.00,8250.00",
    '11/03/2026,"TIM HORTONS #123",5.25,,8244.75',
    "11/03/2026,TIM HORTONS #123,5.25,,8239.50",
    "11/04/2026,MONTHLY FEE,,,8239.50",
  ].join("\n")

  it("guesses the layout and signs money in and out correctly", () => {
    const rows = parseCsv(csv)
    const layout = guessLayout(rows)
    expect(layout.hasHeader).toBe(false)
    expect(layout.mode).toBe("split")
    expect(layout.dateFormat).toBe("mdy")

    const { rows: parsed, problems, summary } = buildRows(rows, layout)
    expect(parsed.map((r) => r.amount)).toEqual([1500, -5.25, -5.25])
    expect(parsed[0].date).toBe("2026-11-02")
    expect(problems).toEqual([{ line: 4, reason: "No amount" }])
    expect(summary).toEqual({ count: 3, moneyIn: 1500, moneyOut: 10.5, from: "2026-11-02", to: "2026-11-03" })
  })
})

describe("header layouts", () => {
  it("finds Debit and Credit columns by name", () => {
    const rows = parseCsv("Transaction Date,Details,Debit,Credit\n2026-11-02,Rent,1200.00,\n2026-11-05,Client payment,,300.00")
    const layout = guessLayout(rows)
    expect(layout.hasHeader).toBe(true)
    expect(layout.mode).toBe("split")
    const { rows: parsed } = buildRows(rows, layout)
    expect(parsed.map((r) => r.amount)).toEqual([-1200, 300])
  })

  it("reads one signed Amount column and can flip it for credit cards", () => {
    const rows = parseCsv("Date,Description,Amount\n2026-11-02,Coffee,4.10\n2026-11-03,Payment,-100.00")
    const layout = guessLayout(rows)
    expect(layout.mode).toBe("signed")
    expect(buildRows(rows, layout).rows.map((r) => r.amount)).toEqual([4.1, -100])
    expect(buildRows(rows, { ...layout, positiveIsOut: true }).rows.map((r) => r.amount)).toEqual([-4.1, 100])
  })

  it("lists unreadable rows as problems instead of guessing", () => {
    const rows = parseCsv("Date,Description,Amount\nnot-a-date,Coffee,4.10\n2026-11-03,,5.00\n2026-11-04,Fuel,abc\n2026-11-05,Fuel,0")
    const { rows: parsed, problems } = buildRows(rows, guessLayout(rows))
    expect(parsed).toEqual([])
    expect(problems.map((p) => p.line)).toEqual([2, 3, 4, 5])
  })

  it("adds up in cents without drift", () => {
    const rows = parseCsv("Date,Description,Amount\n2026-11-02,A,0.10\n2026-11-02,B,0.20\n2026-11-02,C,-0.30")
    const { summary } = buildRows(rows, guessLayout(rows))
    expect(summary.moneyIn).toBe(0.3)
    expect(summary.moneyOut).toBe(0.3)
  })
})
