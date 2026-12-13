import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"

let sub: Record<string, unknown> = {}
let role = "owner"
vi.mock("../../hooks/useAccount", () => ({ useAccount: () => ({ businessId: "b1", role }) }))
vi.mock("../../hooks/useSubscription", () => ({ useSubscription: () => ({ sub }) }))
vi.mock("../../lib/supabase", () => ({ supabase: {} }))

import TrialNotice from "./TrialNotice"

const inDays = (days: number) => ({
  status: "trialing", is_early_customer: false, stripe_subscription_id: null,
  trial_ends_at: new Date(Date.now() + days * 86400000).toISOString(),
})
const show = (path = "/dashboard") => render(<MemoryRouter initialEntries={[path]}><TrialNotice /></MemoryRouter>)

beforeEach(() => {
  localStorage.clear()
  role = "owner"
})

describe("trial notice", () => {
  it("shows only a banner early in the trial, on the dashboard", () => {
    sub = inDays(20)
    const first = show()
    expect(screen.getByText(/20 days left/)).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    first.unmount()
    show("/invoices")
    expect(screen.queryByText(/days left/)).not.toBeInTheDocument()
  })

  it("pops up near the end, once a day", async () => {
    sub = inDays(2.5)
    const first = show()
    await userEvent.setup().click(screen.getByRole("button", { name: "Remind me later" }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    first.unmount()
    show()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("keeps a banner everywhere after the trial", () => {
    sub = inDays(-1)
    show("/invoices")
    expect(screen.getByText("Your free trial has ended.")).toBeInTheDocument()
  })

  it("shows nothing to early customers or accountants", () => {
    sub = { ...inDays(-1), is_early_customer: true }
    const first = show()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    first.unmount()
    sub = inDays(-1)
    role = "accountant"
    show()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
  })
})
