import { describe, it, expect } from "vitest"
import { mimeFor, setAsidePayload, sha256Hex, shortHash, totalsOf } from "./statementImports"
import { cleanStatement, guessCleanLayout } from "./statementClean"
import { parseCsv } from "./statementCsv"

describe("fingerprint", () => {
  it("is the SHA-256 of the exact bytes", async () => {
    expect(await sha256Hex(new Blob(["abc"]))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
  })
  it("changes when a single byte changes", async () => {
    expect(await sha256Hex(new Blob(["abc"]))).not.toBe(await sha256Hex(new Blob(["abd"])))
  })
  it("is shortened for display", () => {
    expect(shortHash("a".repeat(64))).toBe("aaaaaaaa...aaaaaaaa")
  })
})

describe("content type", () => {
  it("matches what the bucket allows", () => {
    expect(mimeFor("Statement.XLSX")).toContain("spreadsheetml")
    expect(mimeFor("a.csv")).toBe("text/csv")
    expect(mimeFor("a.xls")).toBe("application/vnd.ms-excel")
    expect(mimeFor("a.weird")).toBe("text/plain")
  })
})

describe("set-aside payload", () => {
  it("lists only the rows that are not imported", () => {
    const grid = parseCsv("Date,Description,Withdrawls,Deposits,Balance\n2026-11-02,TIM,5.25,,100\n,,,,\nTotals,,5.25,,\n", true)
    const result = cleanStatement(grid, guessCleanLayout(grid, "bank"))
    const rows = setAsidePayload(result, result.transactions)
    expect(rows.map((r) => r.row)).toEqual(result.setAside.map((s) => s.row))
    expect(rows.every((r) => r.text !== "")).toBe(true)
    expect(rows.length + result.transactions.length).toBe(result.totalRows)
  })
})

describe("totalsOf", () => {
  it("adds money in and money out in whole cents", () => {
    const t = totalsOf([{ amount: 0.1 }, { amount: 0.2 }, { amount: -0.3 }, { amount: "-5.25" }])
    expect(t).toEqual({ count: 4, moneyIn: 0.3, moneyOut: 5.55, net: -5.25 })
  })
  it("handles an empty list", () => {
    expect(totalsOf([])).toEqual({ count: 0, moneyIn: 0, moneyOut: 0, net: 0 })
  })
})
