import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import BankTransactions from "./BankTransactions"

vi.mock("../../hooks/useAccount", () => ({ useAccount: () => ({ loading: false, businessId: "biz-1", role: "owner" }) }))
vi.mock("../../components/ui/Toast", () => ({ useToast: () => vi.fn() }))

const txn = (id: string, name: string, amount: number, batch: string | null) => ({
  id, bank_account_id: "a1", posted_date: "2026-11-05", name, merchant_name: null, amount, currency: "CAD", pending: false, match_status: "unmatched", import_batch_id: batch,
})
let transactions: ReturnType<typeof txn>[] = []
const ranges: number[] = []

function builder(table: string) {
  let from = 0
  const b: any = {}
  b.select = () => b
  b.eq = () => b
  b.order = () => b
  b.range = (start: number) => { from = start; ranges.push(start); return b }
  b.then = (done: (v: unknown) => unknown) => {
    const data = table === "bank_transactions" ? transactions.slice(from, from + 1000)
      : table === "bank_import_batches" ? [{ id: "b1", file_name: "Nxtwave", sheet_name: "Credit Card" }]
      : [{ id: "a1", name: "Credit card", mask: null }]
    return Promise.resolve({ data, error: null }).then(done)
  }
  return b
}
vi.mock("../../lib/supabase", () => ({ supabase: { from: (t: string) => builder(t) } }))

const renderScreen = () => render(<MemoryRouter><BankTransactions /></MemoryRouter>)

describe("BankTransactions filters", () => {
  beforeEach(() => {
    ranges.length = 0
    transactions = [txn("1", "MICROSOFT", -56.4, "b1"), txn("2", "CASH BACK", 42.88, "b1"), txn("3", "FIGMA", -32.71, null)]
  })

  it("filters by direction and source, then clears everything", async () => {
    renderScreen()
    await screen.findByText("MICROSOFT")
    fireEvent.change(screen.getByLabelText("Money in or out"), { target: { value: "out" } })
    expect(screen.queryByText("CASH BACK")).toBeNull()
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "feed" } })
    expect(screen.queryByText("MICROSOFT")).toBeNull()
    expect(screen.getByText("Showing 1 of 3 transactions")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(screen.getByText("Showing 3 of 3 transactions")).toBeTruthy()
  })

  it("loads past the first 1,000 transactions", async () => {
    transactions = Array.from({ length: 1001 }, (_, n) => txn(String(n), `ROW ${n}`, -1, null))
    renderScreen()
    await screen.findByText("Showing 1001 of 1001 transactions", undefined, { timeout: 15000 })
    expect(ranges).toEqual([0, 1000])
  }, 30000)
})
