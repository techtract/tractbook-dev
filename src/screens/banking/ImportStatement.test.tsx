import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import ImportStatement from "./ImportStatement"

const ACCOUNT = { loading: false, businessId: "biz-1", role: "owner" }
const CHART = {
  accounts: [
    { id: "acc-1010", code: "1010", name: "Chequing Account", account_type: "asset", is_active: true },
    { id: "acc-4010", code: "4010", name: "Service Revenue", account_type: "income", is_active: true },
  ],
}

vi.mock("../../hooks/useAccount", () => ({ useAccount: () => ACCOUNT }))
vi.mock("../../hooks/useChart", () => ({ useChart: () => CHART }))

const rpc = vi.fn()

let withAccount = false
let sameFileBefore = false

function listBuilder(table?: string) {
  const b: any = {}
  b.select = vi.fn(() => b)
  b.eq = vi.fn(() => b)
  b.order = vi.fn(() => b)
  b.limit = vi.fn(() => b)
  b.maybeSingle = () => Promise.resolve({ data: null, error: null })
  const rows =
    sameFileBefore && table === "bank_import_batches"
      ? [{ created_at: "2026-12-01T10:00:00Z" }]
      : withAccount && table === "bank_connections"
      ? [{ id: "c1", provider: "manual" }]
      : withAccount && table === "bank_accounts"
        ? [{ id: "a1", connection_id: "c1", name: "TD Chequing", mask: "1234" }]
        : []
  b.then = (resolve: any) => resolve({ data: rows, error: null })
  return b
}

const invoke = vi.fn()
const upload = vi.fn()

vi.mock("../../lib/supabase", () => ({
  supabase: {
    from: vi.fn((t: string) => listBuilder(t)),
    rpc: (...args: unknown[]) => rpc(...args),
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    storage: { from: () => ({ upload: (...args: unknown[]) => upload(...args) }) },
  },
}))

// TD EasyWeb style: no header row, Date, Description, Withdrawals, Deposits, Balance
const TD_CSV = [
  "11/02/2026,E-TRANSFER RECEIVED ACME,,1500.00,8250.00",
  "11/03/2026,TIM HORTONS #123,5.25,,8244.75",
  "11/03/2026,TIM HORTONS #123,5.25,,8239.50",
].join("\n")

// Same style with account details above, a bad date, a totals line and a blank row
const MESSY_CSV = [
  "TD Canada Trust,,,,",
  "Date,Description,Withdrawals,Deposits,Balance",
  "11/02/2026,E-TRANSFER RECEIVED ACME,,1500.00,8250.00",
  "31/13/2026,BAD DATE ROW,5.25,,8244.75",
  ",,,,",
  "Totals,,5.25,1500.00,",
].join("\n")

beforeEach(() => {
  withAccount = false
  sameFileBefore = false
  upload.mockReset()
  upload.mockResolvedValue({ data: {}, error: null })
  invoke.mockReset()
  invoke.mockResolvedValue({ data: null, error: { message: "not available" } })
  rpc.mockReset()
  rpc.mockImplementation((fn: string) => {
    if (fn === "create_manual_bank_account") return Promise.resolve({ data: "bank-acct-1", error: null })
    if (fn === "start_bank_import") return Promise.resolve({ data: { batch_id: "batch-1", storage_path: "biz-1/batch-1/original.csv" }, error: null })
    if (fn === "import_bank_rows") return Promise.resolve({ data: { received: 3, inserted: 3, skipped: 0 }, error: null })
    if (fn === "complete_bank_import") return Promise.resolve({ data: { imported: 3, already_there: 0 }, error: null })
    return Promise.resolve({ data: null, error: { message: "unexpected call" } })
  })
})

const renderScreen = () =>
  render(
    <MemoryRouter>
      <ImportStatement />
    </MemoryRouter>
  )

describe("ImportStatement", () => {
  it("walks Upload, Map data, Review and imports a TD-style CSV with money in positive and money out negative", async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.type(await screen.findByLabelText("Account name"), "TD Chequing")
    await user.upload(screen.getByLabelText("Statement file"), new File([TD_CSV], "td.csv", { type: "text/csv" }))

    await user.click(await screen.findByRole("button", { name: "Continue" }))
    expect(await screen.findByText("Review before importing", {}, { timeout: 4000 })).toBeTruthy()
    expect(screen.getByText(/3 imported \+ 0 set aside = 3 rows in your file/)).toBeTruthy()
    expect(screen.getByText("The balance check passed")).toBeTruthy()

    await user.click(screen.getByRole("button", { name: "Import 3 and send to Klara" }))

    await waitFor(() => expect(rpc).toHaveBeenCalledWith("import_bank_rows", expect.anything()))
    expect(rpc).toHaveBeenCalledWith("create_manual_bank_account", {
      p_business_id: "biz-1",
      p_institution: "TD Canada Trust",
      p_name: "TD Chequing",
      p_mask: "",
      p_ledger_account_id: "acc-1010",
    })
    expect(rpc).toHaveBeenCalledWith("import_bank_rows", {
      p_bank_account_id: "bank-acct-1",
      p_batch_id: "batch-1",
      p_rows: [
        { date: "2026-11-02", description: "E-TRANSFER RECEIVED ACME", amount: 1500, row: 1 },
        { date: "2026-11-03", description: "TIM HORTONS #123", amount: -5.25, row: 2 },
        { date: "2026-11-03", description: "TIM HORTONS #123", amount: -5.25, row: 3 },
      ],
    })
    // The original file is kept, the record is opened first and closed last.
    const start = rpc.mock.calls.find((c) => c[0] === "start_bank_import")![1] as { p_file: Record<string, unknown>; p_set_aside: unknown[] }
    expect(start.p_file.file_name).toBe("td.csv")
    expect(String(start.p_file.file_sha256)).toMatch(/^[0-9a-f]{64}$/)
    expect(start.p_file.expected_count).toBe(3)
    expect(start.p_set_aside).toEqual([])
    expect(upload).toHaveBeenCalledWith("biz-1/batch-1/original.csv", expect.any(File), { contentType: "text/csv", upsert: false })
    const order = rpc.mock.calls.map((c) => c[0])
    expect(order.indexOf("start_bank_import")).toBeLessThan(order.indexOf("import_bank_rows"))
    expect(order[order.length - 1]).toBe("complete_bank_import")
  }, 20000)

  it("imports nothing when the original file cannot be saved", async () => {
    upload.mockResolvedValue({ data: null, error: { message: "storage down" } })
    const user = userEvent.setup()
    renderScreen()
    await user.type(await screen.findByLabelText("Account name"), "TD Chequing")
    await user.upload(screen.getByLabelText("Statement file"), new File([TD_CSV], "td.csv", { type: "text/csv" }))
    await user.click(await screen.findByRole("button", { name: "Continue" }))
    await screen.findByText("Review before importing", {}, { timeout: 4000 })
    await user.click(screen.getByRole("button", { name: "Import 3 and send to Klara" }))
    expect((await screen.findByRole("alert")).textContent).toMatch(/original file could not be saved/i)
    expect(rpc.mock.calls.some((c) => c[0] === "import_bank_rows")).toBe(false)
  }, 20000)

  it("sets aside headings, bad dates and totals, and accounts for every row", async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.type(await screen.findByLabelText("Account name"), "TD Chequing")
    await user.upload(screen.getByLabelText("Statement file"), new File([MESSY_CSV], "td.csv", { type: "text/csv" }))
    await user.click(await screen.findByRole("button", { name: "Continue" }))
    expect(await screen.findByText("Review before importing", {}, { timeout: 4000 })).toBeTruthy()
    expect(screen.getByText(/1 imported \+ 5 set aside = 6 rows in your file/)).toBeTruthy()
    expect(screen.getByText("Needs a look")).toBeTruthy()
    expect(screen.getByText("Totals row")).toBeTruthy()
    expect(screen.getByText("Column headings")).toBeTruthy()
  }, 20000)

  it("explains what to do when a PDF is chosen", async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.type(await screen.findByLabelText("Account name"), "TD Chequing")
    await user.upload(screen.getByLabelText("Statement file"), new File(["%PDF"], "statement.pdf", { type: "application/pdf" }))
    expect(await screen.findByText("That looks like a PDF")).toBeTruthy()
    expect(screen.getByRole("dialog").textContent).toMatch(/convert the PDF to Excel first/)
    expect(rpc).not.toHaveBeenCalled()
  })

  it("does not offer income accounts to link a bank account to", async () => {
    renderScreen()
    const select = (await screen.findByLabelText("Matches this account in your chart")) as HTMLSelectElement
    const labels = Array.from(select.options).map((o) => o.textContent)
    expect(labels).toEqual(["1010 Chequing Account"])
  })

  it("asks for the account name before a file is chosen", async () => {
    const user = userEvent.setup()
    renderScreen()
    await screen.findByLabelText("Account name")
    await user.upload(screen.getByLabelText("Statement file"), new File([TD_CSV], "td.csv", { type: "text/csv" }))
    expect((await screen.findByRole("alert")).textContent).toMatch(/give the account a name/i)
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
  })

  it("shows what Klara found before mapping when the reader answers", async () => {
    invoke.mockResolvedValue({
      data: {
        structure: {
          header_row: 2,
          columns: { date: 1, description: 2, money_out: 3, money_in: 4, amount: null, direction_marker: null, balance: 5, reference: null },
          positive_is_out: null,
          confidence: "high",
          note: "Headings are on row 2.",
        },
      },
      error: null,
    })
    const user = userEvent.setup()
    renderScreen()
    await user.type(await screen.findByLabelText("Account name"), "TD Chequing")
    await user.upload(screen.getByLabelText("Statement file"), new File([MESSY_CSV], "td.csv", { type: "text/csv" }))
    expect(await screen.findByText("Here is what Klara found")).toBeTruthy()
    expect(screen.getByText("Klara is sure")).toBeTruthy()
    expect(invoke).toHaveBeenCalledWith("ai-statement-structure", expect.anything())
    await user.click(screen.getByRole("button", { name: "Looks right, continue" }))
    expect(await screen.findByText("Map your fields to Tractbook fields")).toBeTruthy()
  })

  it("goes straight to mapping with a note when the reader is not available", async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.type(await screen.findByLabelText("Account name"), "TD Chequing")
    await user.upload(screen.getByLabelText("Statement file"), new File([MESSY_CSV], "td.csv", { type: "text/csv" }))
    expect(await screen.findByText("Map your fields to Tractbook fields")).toBeTruthy()
    expect(screen.getByText(/could not read this layout today/i)).toBeTruthy()
  })

  it("shows the chosen file as ready with a Continue button after coming Back", async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.type(await screen.findByLabelText("Account name"), "TD Chequing")
    await user.upload(screen.getByLabelText("Statement file"), new File([MESSY_CSV], "td.csv", { type: "text/csv" }))
    await screen.findByText("Map your fields to Tractbook fields")
    const backs = screen.getAllByRole("button", { name: "Back" })
    await user.click(backs[backs.length - 1])
    expect(await screen.findByText("td.csv")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Change file" })).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("Map your fields to Tractbook fields")).toBeTruthy()
  })

  it("reads the file again when the account is changed after Back", async () => {
    withAccount = true
    const user = userEvent.setup()
    renderScreen()
    await screen.findByRole("option", { name: /TD Chequing/ })
    await user.upload(screen.getByLabelText("Statement file"), new File([MESSY_CSV], "td.csv", { type: "text/csv" }))
    await screen.findByText("Map your fields to Tractbook fields")
    expect(invoke).toHaveBeenCalledTimes(1)
    const backs = screen.getAllByRole("button", { name: "Back" })
    await user.click(backs[backs.length - 1])
    await user.selectOptions(await screen.findByLabelText("Which account is this?"), "new")
    await user.type(await screen.findByLabelText("Account name"), "New card")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await screen.findByText("Map your fields to Tractbook fields")
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  it("warns before importing a file that was already imported, and imports only if confirmed", async () => {
    sameFileBefore = true
    const user = userEvent.setup()
    renderScreen()
    await user.type(await screen.findByLabelText("Account name"), "TD Chequing")
    await user.upload(screen.getByLabelText("Statement file"), new File([TD_CSV], "td.csv", { type: "text/csv" }))
    await user.click(await screen.findByRole("button", { name: "Continue" }))
    await screen.findByText("Review before importing", {}, { timeout: 4000 })
    await user.click(screen.getByRole("button", { name: "Import 3 and send to Klara" }))
    expect(await screen.findByText("You already imported this exact file")).toBeTruthy()
    expect(rpc.mock.calls.some((c) => c[0] === "start_bank_import")).toBe(false)
    await user.click(screen.getByRole("button", { name: "Import again" }))
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("start_bank_import", expect.anything()))
  }, 20000)
})
