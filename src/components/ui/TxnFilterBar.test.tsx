import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import TxnFilterBar from "./TxnFilterBar"
import { NO_FILTER } from "../../lib/txnFilters"

describe("TxnFilterBar", () => {
  it("always shows Clear filters, switched off until something is filtered", () => {
    const onChange = vi.fn()
    const { rerender } = render(<TxnFilterBar value={NO_FILTER} onChange={onChange} />)
    const button = screen.getByRole("button", { name: "Clear filters" }) as HTMLButtonElement
    expect(button.disabled).toBe(true)

    rerender(<TxnFilterBar value={{ ...NO_FILTER, direction: "out" }} onChange={onChange} />)
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    expect(onChange).toHaveBeenCalledWith(NO_FILTER)
  })
})
