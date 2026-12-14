import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Routes, Route } from "react-router-dom"

const maybeSingle = vi.fn()
vi.mock("../../lib/supabase", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }) },
}))

import ChoosePlan from "./ChoosePlan"

function show() {
  render(
    <MemoryRouter initialEntries={[{ pathname: "/plan", state: { businessId: "b1" } }]}>
      <Routes>
        <Route path="/plan" element={<ChoosePlan />} />
        <Route path="/dashboard" element={<p>Dashboard here</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => maybeSingle.mockReset())

describe("plan screen", () => {
  it("shows the price and trial end date, then goes to the dashboard", async () => {
    maybeSingle.mockResolvedValue({ data: { trial_ends_at: "2027-01-12T15:00:00Z", is_early_customer: false } })
    show()
    expect(screen.getByText("$19")).toBeInTheDocument()
    expect(await screen.findByText(/runs until January 12, 2027/)).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole("button", { name: "Start free trial" }))
    expect(await screen.findByText("Dashboard here", {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it("still works when the trial can't be read", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: "no table" } })
    show()
    expect(screen.getByRole("button", { name: "Start free trial" })).toBeEnabled()
    expect(screen.queryByText(/runs until/)).not.toBeInTheDocument()
  })
})
