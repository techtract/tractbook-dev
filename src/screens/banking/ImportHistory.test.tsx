import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import ImportHistory from "./ImportHistory"
import ImportDetail from "./ImportDetail"
import { sha256Hex } from "../../lib/statementImports"

let ROLE = "owner"
vi.mock("../../hooks/useAccount", () => ({ useAccount: () => ({ loading: false, businessId: "biz-1", role: ROLE }) }))
vi.mock("../../components/ui/Toast", () => ({ useToast: () => toast }))

const toast = vi.fn()
const rpc = vi.fn()
const download = vi.fn()
const remove = vi.fn()

const CSV = "Date,Description,Withdrawls,Deposits\n2026-11-02,TIM HORTONS,5.25,\n"

let batch: Record<string, unknown>
let transactions: Record<string, unknown>[]
let setAside: Record<string, unknown>[]

function builder(table: string) {
  const b: any = {}
  b.select = vi.fn(() => b)
  b.eq = vi.fn(() => b)
  b.order = vi.fn(() => b)
  b.limit = vi.fn(() => b)
  b.range = vi.fn(() => b)
  b.maybeSingle = () => Promise.resolve({ data: batch, error: null })
  const data = table === "bank_import_batches" ? [batch] : table === "bank_transactions" ? transactions : setAside
  b.then = (resolve: any) => resolve({ data, error: null, count: data.length })
  return b
}

vi.mock("../../lib/supabase", () => ({
  supabase: {
    from: (t: string) => builder(t),
    rpc: (...a: unknown[]) => rpc(...a),
    auth: { getUser: () => Promise.resolve({ data: { user: { id: "user-1" } } }) },
    storage: { from: () => ({ download: (...a: unknown[]) => download(...a), remove: (...a: unknown[]) => remove(...a) }) },
  },
}))

beforeEach(async () => {
  ROLE = "owner"
  toast.mockReset()
  rpc.mockReset()
  download.mockReset()
  remove.mockReset()
  download.mockResolvedValue({ data: new Blob([CSV]), error: null })
  remove.mockResolvedValue({ error: null })
  batch = {
    id: "b1", business_id: "biz-1", bank_account_id: "a1", account_name: "TD Chequing", imported_by: "user-1",
    file_name: "td.csv", sheet_name: "CSV", file_size: 60, file_sha256: await sha256Hex(new Blob([CSV])), storage_path: "biz-1/b1/original.csv",
    kind: "bank", total_rows: 3, expected_count: 1, imported_count: 1, skipped_count: 0, set_aside_count: 1,
    proof: { status: "passed", message: "The balance check passed.", moneyIn: 0, moneyOut: 5.25, opening: null, closing: null, expectedClosing: null },
    layout: {}, reader_source: "klara", reader_confidence: "high", status: "complete",
    created_at: "2026-12-07T10:00:00Z", completed_at: "2026-12-07T10:00:05Z", file_deleted_at: null, file_deleted_by: null, file_delete_reason: null,
  }
  transactions = [
    { source_row: 2, posted_date: "2026-11-02", name: "TIM HORTONS", amount: -5.25 },
    { source_row: 3, posted_date: "2026-11-03", name: "E-TRANSFER ACME", amount: 1500 },
  ]
  setAside = [
    { id: "s1", source_row: 1, kind: "heading", reason: "Column headings", row_text: "Date | Description", needs_look: false, added_at: null },
    { id: "s2", source_row: 9, kind: "bad_date", reason: "The date could not be read", row_text: "Nov-ish | SHELL GAS | 40.00", needs_look: true, added_at: null },
  ]
})

function renderDetail(path = "/banking/imports/b1") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/banking/imports" element={<ImportHistory />} />
        <Route path="/banking/imports/:id" element={<ImportDetail />} />
      </Routes>
    </MemoryRouter>
  )
}

describe("Import history", () => {
  it("lists each import with its counts and balance check", async () => {
    renderDetail("/banking/imports")
    expect(await screen.findByText("td.csv")).toBeTruthy()
    expect(screen.getByText("TD Chequing")).toBeTruthy()
    expect(screen.getByText("Passed")).toBeTruthy()
  })

  it("is not shown to people who cannot edit the books", async () => {
    ROLE = "viewer"
    renderDetail("/banking/imports")
    expect(await screen.findByText(/Only the business owner or an admin can see import history/)).toBeTruthy()
    expect(screen.queryByText("td.csv")).toBeNull()
  })
})

describe("Import detail", () => {
  it("shows what Klara prepared, what was not imported, and the balance check", async () => {
    const user = userEvent.setup()
    renderDetail()
    expect(await screen.findByText("TIM HORTONS")).toBeTruthy()
    await user.click(screen.getByRole("tab", { name: "Not imported" }))
    expect(screen.getByText("Column headings")).toBeTruthy()
    await user.click(screen.getByRole("tab", { name: "Balance check" }))
    expect(screen.getByText("The balance check passed.")).toBeTruthy()
  })

  it("opens the original file and confirms its fingerprint matches", async () => {
    const user = userEvent.setup()
    renderDetail()
    await screen.findByText("TIM HORTONS")
    await user.click(screen.getByRole("tab", { name: "What you uploaded" }))
    expect(await screen.findByText(/exactly the file you uploaded/i)).toBeTruthy()
    expect(screen.getByText("Description")).toBeTruthy()
  })

  it("warns when the stored file no longer matches its fingerprint", async () => {
    download.mockResolvedValue({ data: new Blob([CSV + "tampered"]), error: null })
    const user = userEvent.setup()
    renderDetail()
    await screen.findByText("TIM HORTONS")
    await user.click(screen.getByRole("tab", { name: "What you uploaded" }))
    expect((await screen.findByRole("alert")).textContent).toMatch(/does not match the fingerprint/i)
  })

  it("lets only the owner delete, and only after the file name and a reason are typed", async () => {
    rpc.mockResolvedValue({ data: { storage_path: "biz-1/b1/original.csv" }, error: null })
    const user = userEvent.setup()
    renderDetail()
    await user.click(await screen.findByRole("button", { name: "Delete original file" }))
    const confirm = screen.getAllByRole("button", { name: "Delete original file" }).pop()!
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    await user.type(screen.getByLabelText("Why are you deleting it?"), "Wrong account")
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    await user.type(screen.getByRole("textbox", { name: /type/i }), "td.csv")
    expect((confirm as HTMLButtonElement).disabled).toBe(false)
    await user.click(confirm)
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("delete_bank_import_file", { p_batch_id: "b1", p_reason: "Wrong account" }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith(["biz-1/b1/original.csv"]))
  })

  it("does not remove the stored file when the database refuses the delete", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Cannot delete: 1 transaction(s) from this file are already in your books." } })
    const user = userEvent.setup()
    renderDetail()
    await user.click(await screen.findByRole("button", { name: "Delete original file" }))
    await user.type(screen.getByLabelText("Why are you deleting it?"), "x")
    await user.type(screen.getByRole("textbox", { name: /type/i }), "td.csv")
    await user.click(screen.getAllByRole("button", { name: "Delete original file" }).pop()!)
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" })))
    expect(remove).not.toHaveBeenCalled()
  })

  it("does not offer delete to an admin", async () => {
    ROLE = "admin"
    renderDetail()
    await screen.findByText("TIM HORTONS")
    expect(screen.queryByRole("button", { name: "Delete original file" })).toBeNull()
    expect(screen.getByRole("button", { name: "Download original file" })).toBeTruthy()
  })

  it("keeps the fingerprint and says so when the file was deleted", async () => {
    batch = { ...batch, file_deleted_at: "2026-12-08T10:00:00Z", file_delete_reason: "Wrong account" }
    renderDetail()
    expect(await screen.findByText(/original file was deleted/i)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Download original file" })).toBeNull()
  })

  it("shows our totals of the imported rows, labelled as not the bank's", async () => {
    renderDetail()
    expect(await screen.findByText("Total of 2 transactions")).toBeTruthy()
    expect(screen.getAllByText(/not (the bank's|from your bank)/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/\$1,494\.75/).length).toBeGreaterThan(0)
  })

  it("adds a needs-a-look row to Klara after the date, amount and description are filled in", async () => {
    rpc.mockResolvedValue({ data: { added: true }, error: null })
    const user = userEvent.setup()
    renderDetail()
    await screen.findByText("Total of 2 transactions")
    await user.click(screen.getByRole("tab", { name: "Not imported" }))
    expect(screen.getByText("Left out on purpose")).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Add to Klara" }))
    await user.click(screen.getByRole("button", { name: "Add this row" }))
    expect((await screen.findByRole("alert")).textContent).toMatch(/date/i)
    expect(rpc).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText(/Date/), "2026-11-04")
    await user.type(screen.getByLabelText("Amount"), "-40")
    await user.click(screen.getByRole("button", { name: "Add this row" }))
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("add_set_aside_row", { p_set_aside_id: "s2", p_date: "2026-11-04", p_amount: -40, p_description: "Nov-ish SHELL GAS 40.00" }))
  })

  it("shows the database's message when adding a row is refused", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "This row was already added." } })
    const user = userEvent.setup()
    renderDetail()
    await screen.findByText("Total of 2 transactions")
    await user.click(screen.getByRole("tab", { name: "Not imported" }))
    await user.click(screen.getByRole("button", { name: "Add to Klara" }))
    await user.type(screen.getByLabelText(/Date/), "2026-11-04")
    await user.type(screen.getByLabelText("Amount"), "-40")
    await user.click(screen.getByRole("button", { name: "Add this row" }))
    expect((await screen.findByRole("alert")).textContent).toMatch(/already added/)
  })

  it("marks a row that was added", async () => {
    setAside = [{ ...setAside[1], added_at: "2026-12-07T11:00:00Z" }]
    const user = userEvent.setup()
    renderDetail()
    await screen.findByText("Total of 2 transactions")
    await user.click(screen.getByRole("tab", { name: "Not imported" }))
    expect(screen.getByText("Added to Klara")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Add to Klara" })).toBeNull()
  })
})
