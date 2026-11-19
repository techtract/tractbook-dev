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

function listBuilder() {
  const b: any = {}
  b.select = vi.fn(() => b)
  b.eq = vi.fn(() => b)
  b.order = vi.fn(() => b)
  b.then = (resolve: any) => resolve({ data: [], error: null })
  return b
}

vi.mock("../../lib/supabase", () => ({
  supabase: {
    from: vi.fn(() => listBuilder()),
    rpc: (...args: unknown[]) => rpc(...args),
  },
}))

// TD EasyWeb style: no header row, Date, Description, Withdrawals, Deposits, Balance
const TD_CSV = [
  "11/02/2026,E-TRANSFER RECEIVED ACME,,1500.00,8250.00",
  "11/03/2026,TIM HORTONS #123,5.25,,8244.75",
  "11/03/2026,TIM HORTONS #123,5.25,,8239.50",
].join("\n")

beforeEach(() => {
  rpc.mockReset()
  rpc.mockImplementation((fn: string) => {
    if (fn === "create_manual_bank_account") return Promise.resolve({ data: "bank-acct-1", error: null })
    if (fn === "import_bank_rows") return Promise.resolve({ data: { received: 3, inserted: 3, skipped: 0 }, error: null })
    return Promise.resolve({ data: null, error: { message: "unexpected call" } })
  })
})

describe("ImportStatement", () => {
  it("creates the account, then imports a TD-style CSV with money in positive and money out negative", async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <ImportStatement />
      </MemoryRouter>
    )

    await user.type(await screen.findByLabelText("Account name"), "TD Chequing")
    await user.upload(screen.getByLabelText("Statement CSV file"), new File([TD_CSV], "td.csv", { type: "text/csv" }))

    expect(await screen.findByText("3 transactions ready")).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Import 3 transactions" }))

    await waitFor(() => expect(screen.getByText(/Imported 3 new transactions/)).toBeTruthy())

    expect(rpc).toHaveBeenCalledWith("create_manual_bank_account", {
      p_business_id: "biz-1",
      p_institution: "TD Canada Trust",
      p_name: "TD Chequing",
      p_mask: "",
      p_ledger_account_id: "acc-1010",
    })
    expect(rpc).toHaveBeenCalledWith("import_bank_rows", {
      p_bank_account_id: "bank-acct-1",
      p_rows: [
        { date: "2026-11-02", description: "E-TRANSFER RECEIVED ACME", amount: 1500 },
        { date: "2026-11-03", description: "TIM HORTONS #123", amount: -5.25 },
        { date: "2026-11-03", description: "TIM HORTONS #123", amount: -5.25 },
      ],
    })
  })

  it("does not offer income accounts to link a bank account to", async () => {
    render(
      <MemoryRouter>
        <ImportStatement />
      </MemoryRouter>
    )
    const select = (await screen.findByLabelText("Matches this account in your chart")) as HTMLSelectElement
    const labels = Array.from(select.options).map((o) => o.textContent)
    expect(labels).toEqual(["1010 Chequing Account"])
  })

  it("asks for an account name before importing", async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <ImportStatement />
      </MemoryRouter>
    )
    await screen.findByLabelText("Account name")
    await user.upload(screen.getByLabelText("Statement CSV file"), new File([TD_CSV], "td.csv", { type: "text/csv" }))
    await user.click(await screen.findByRole("button", { name: "Import 3 transactions" }))
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(rpc).not.toHaveBeenCalled()
  })
})
