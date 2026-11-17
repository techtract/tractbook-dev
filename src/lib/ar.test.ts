import { describe, expect, it } from "vitest"
import { matchConfidence, reminderText, stageFor } from "./ar"

describe("stageFor", () => {
  it("waits until 3 days before due", () => {
    expect(stageFor(10)).toBeNull()
    expect(stageFor(4)).toBeNull()
    expect(stageFor(3)).toBe("upcoming")
    expect(stageFor(0)).toBe("upcoming")
  })
  it("gets firmer the later it is", () => {
    expect(stageFor(-1)).toBe("gentle")
    expect(stageFor(-6)).toBe("gentle")
    expect(stageFor(-7)).toBe("firm")
    expect(stageFor(-29)).toBe("firm")
    expect(stageFor(-30)).toBe("final")
  })
})

describe("reminderText", () => {
  it("mentions invoice, amount and days", () => {
    const t = reminderText({ stage: "firm", customer: "Ann", business: "Acme", number: "INV-7", balance: "$100.00", dueDate: "2026-10-01", daysLate: 12 })
    expect(t.subject).toContain("INV-7")
    expect(t.body).toContain("12 days")
    expect(t.body).toContain("$100.00")
  })
})

describe("matchConfidence", () => {
  const base = { depositCents: 50000, balanceCents: 50000, depositText: "", customerName: "Blue Sky Bakery Ltd", invoiceNumber: "INV-0012" }
  it("is High with exact amount and invoice number", () => {
    expect(matchConfidence({ ...base, depositText: "ETRANSFER INV-0012" })?.confidence).toBe(0.99)
  })
  it("is High with exact amount and customer name", () => {
    expect(matchConfidence({ ...base, depositText: "E-TRANSFER BLUE SKY BAKERY" })?.confidence).toBe(0.96)
  })
  it("is Low with only the amount", () => {
    expect(matchConfidence({ ...base, depositText: "DEPOSIT" })?.confidence).toBe(0.6)
  })
  it("rejects overpayment, zero and unrelated deposits", () => {
    expect(matchConfidence({ ...base, depositCents: 60000, depositText: "BLUE SKY BAKERY" })).toBeNull()
    expect(matchConfidence({ ...base, depositCents: 0 })).toBeNull()
    expect(matchConfidence({ ...base, depositCents: 12345, depositText: "STARBUCKS" })).toBeNull()
  })
  it("treats a named part payment as Low", () => {
    expect(matchConfidence({ ...base, depositCents: 20000, depositText: "Blue Sky Bakery" })?.confidence).toBe(0.55)
  })
})
