import { describe, it, expect, vi } from "vitest"
import { buildSample, chooseStructure, maskCell, requestStructure, validateStructure } from "./statementAi"
import { parseCsv } from "./statementCsv"

const grid = (csv: string) => parseCsv(csv, true)

// A layout the standard rules cannot read: odd headings, account details above, a footer
const ODD = grid(
  [
    "Account 12345678901,,,,",
    "Statement for Nov 2026,,,,",
    ",,,,",
    "Txn Dt,Particulars,Spent,Received,Running",
    "2026-11-02,E-TRANSFER ACME,,1500.00,8250.00",
    "2026-11-03,TIM HORTONS,5.25,,8244.75",
    "2026-11-04,TIM HORTONS,5.25,,8239.50",
    "Total,,10.50,1500.00,",
  ].join("\n")
)

const GOOD = {
  header_row: 4,
  columns: { date: 1, description: 2, money_out: 3, money_in: 4, amount: null, direction_marker: null, balance: 5, reference: null },
  positive_is_out: null,
  confidence: "high",
  note: "Headings are on row 4.",
}

describe("masking", () => {
  it("hides long numbers and emails but keeps amounts and dates", () => {
    expect(maskCell("Acct 12345678901")).toBe("Acct ****8901")
    expect(maskCell("pay jo@x.com now")).toBe("pay [email] now")
    expect(maskCell("4500 1234 5678 9012")).toBe("**** **** **** 9012")
    expect(maskCell("1234567.89")).toBe("1234567.89")
    expect(maskCell("2026-11-02")).toBe("2026-11-02")
  })

  it("sends only the first 40 and last 20 rows", () => {
    const big = Array.from({ length: 500 }, (_, i) => [`r${i}`, "x"])
    const s = buildSample(big)
    expect(s.rows).toHaveLength(60)
    expect(s.totalRows).toBe(500)
    expect(s.rows[0].n).toBe(1)
    expect(s.rows[59].n).toBe(500)
  })
})

describe("validating Klara's answer", () => {
  it("accepts a sensible answer", () => {
    const v = validateStructure(GOOD, ODD)!
    expect(v.headerRow).toBe(3)
    expect([v.dateCol, v.descCol, v.outCol, v.inCol, v.balanceCol]).toEqual([0, 1, 2, 3, 4])
  })

  it("rejects columns that do not exist, repeats, or a missing date", () => {
    expect(validateStructure({ ...GOOD, columns: { ...GOOD.columns, balance: 9 } }, ODD)).toBeNull()
    expect(validateStructure({ ...GOOD, columns: { ...GOOD.columns, balance: 1 } }, ODD)).toBeNull()
    expect(validateStructure({ ...GOOD, columns: { ...GOOD.columns, date: null } }, ODD)).toBeNull()
    expect(validateStructure({ ...GOOD, header_row: 99 }, ODD)).toBeNull()
    expect(validateStructure("nonsense", ODD)).toBeNull()
  })

  it("rejects an amount column used together with an out and in pair", () => {
    expect(validateStructure({ ...GOOD, columns: { ...GOOD.columns, amount: 5, balance: null } }, ODD)).toBeNull()
  })
})

describe("choosing between Klara and the rules", () => {
  it("uses Klara's layout when it reads more transactions", () => {
    const c = chooseStructure(ODD, "bank", validateStructure(GOOD, ODD))
    expect(c.source).toBe("klara")
    expect(c.layout.headerRow).toBe(3)
  })

  it("falls back to the rules when there is no answer", () => {
    expect(chooseStructure(ODD, "bank", null).source).toBe("rules")
  })

  it("never lets a worse answer win", () => {
    const wrong = validateStructure({ ...GOOD, header_row: 4, columns: { date: 2, description: 1, money_out: 3, money_in: 4, amount: null, direction_marker: null, balance: null, reference: null } }, ODD)!
    const c = chooseStructure(ODD, "bank", wrong)
    expect(c.source).toBe("rules")
  })
})

describe("asking the backend", () => {
  it("returns the checked structure", async () => {
    const invoke = vi.fn().mockResolvedValue({ data: { structure: GOOD }, error: null })
    const s = await requestStructure(invoke, { businessId: "b", sheetName: "S", kind: "bank", grid: ODD })
    expect(s?.headerRow).toBe(3)
    const body = invoke.mock.calls[0][1].body as { rows: { cells: string[] }[] }
    expect(JSON.stringify(body)).not.toContain("12345678901")
  })

  it("returns null on error, timeout, missing function or garbage", async () => {
    expect(await requestStructure(vi.fn().mockResolvedValue({ data: null, error: { message: "x" } }), { businessId: "b", sheetName: "S", kind: "bank", grid: ODD })).toBeNull()
    expect(await requestStructure(vi.fn().mockRejectedValue(new Error("offline")), { businessId: "b", sheetName: "S", kind: "bank", grid: ODD })).toBeNull()
    expect(await requestStructure(undefined, { businessId: "b", sheetName: "S", kind: "bank", grid: ODD })).toBeNull()
    expect(await requestStructure(vi.fn().mockResolvedValue({ data: { structure: { columns: {} } }, error: null }), { businessId: "b", sheetName: "S", kind: "bank", grid: ODD })).toBeNull()
    expect(await requestStructure(vi.fn((): Promise<{ data: unknown; error: unknown }> => new Promise(() => {})), { businessId: "b", sheetName: "S", kind: "bank", grid: ODD }, 20)).toBeNull()
  })
})
