import { describe, expect, it, vi } from "vitest"

vi.mock("./supabase", () => ({ supabase: {} }))

import { newestPayments, type InvoiceRef, type PaymentRow } from "./receivedPayments"

const invoice: InvoiceRef = { id: "a", invoice_number: "INV-0001", currency: "CAD", customers: { name: "Alex" } }
const pay = (id: string, date: string, invoice_id = "a"): PaymentRow => ({
  id,
  invoice_id,
  payment_date: date,
  amount: 10,
  method: "stripe",
})

describe("newestPayments", () => {
  it("attaches the invoice and lists the newest first", () => {
    const list = newestPayments([pay("old", "2026-12-01"), pay("new", "2026-12-14")], [invoice])
    expect(list.map((p) => p.id)).toEqual(["new", "old"])
    expect(list[0].invoice.invoice_number).toBe("INV-0001")
  })

  it("leaves out payments that belong to another business's invoice", () => {
    expect(newestPayments([pay("x", "2026-12-14", "other")], [invoice])).toEqual([])
  })

  it("keeps only the requested number", () => {
    expect(newestPayments([pay("1", "2026-12-01"), pay("2", "2026-12-02")], [invoice], 1)).toHaveLength(1)
  })
})
