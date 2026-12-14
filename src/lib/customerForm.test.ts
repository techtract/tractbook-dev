import { describe, expect, it } from "vitest"
import { EMPTY_CUSTOMER, filledTabs, fromRow, suggestedName, toRow } from "./customerForm"

const v = (over: Partial<typeof EMPTY_CUSTOMER>) => ({ ...EMPTY_CUSTOMER, ...over })

describe("customer form", () => {
  it("suggests the person's name, with a title only if one was picked", () => {
    expect(suggestedName(v({ firstName: "Alex", lastName: "James" }))).toBe("Alex James")
    expect(suggestedName(v({ title: "Dr.", firstName: "Alex" }))).toBe("Dr. Alex")
    expect(suggestedName(v({ title: "Dr.", companyName: " Acme " }))).toBe("Acme")
  })

  it("keeps an address that has no street line", () => {
    expect(toRow("A", v({ billingCity: "Toronto" })).billing_address?.city).toBe("Toronto")
    expect(toRow("A", v({})).billing_address).toBeNull()
  })

  it("drops the shipping address when it matches billing", () => {
    expect(toRow("A", v({ shippingCity: "Ajax" })).shipping_address).toBeNull()
  })

  it("marks only the tabs that have details", () => {
    expect(filledTabs(v({}))).toEqual({ contact: false, billing: false, shipping: false })
    expect(filledTabs(v({ email: "a@b.ca", shippingSameAsBilling: false }))).toEqual({ contact: true, billing: false, shipping: true })
  })

  it("reads a saved customer back unchanged", () => {
    const saved = toRow("A", v({ firstName: "Alex", currency: "USD", billingCity: "Toronto" }))
    expect(toRow("A", fromRow(saved))).toEqual(saved)
  })
})
