import { describe, expect, it } from "vitest"
import { aiConfidence, historyAccount, normalizeMerchant, tierFor } from "./klara"

describe("klara rules", () => {
  it("assigns tiers at the agreed lines", () => {
    expect(tierFor(0.95)).toBe("high")
    expect(tierFor(0.949)).toBe("medium")
    expect(tierFor(0.7)).toBe("medium")
    expect(tierFor(0.69)).toBe("low")
  })

  it("normalizes merchant names so repeats match", () => {
    expect(normalizeMerchant("UBER *TRIP 8823 TORONTO")).toBe(normalizeMerchant("Uber Trip 1190 Toronto"))
    expect(normalizeMerchant(null)).toBe("")
  })

  it("never lets the AI alone reach High", () => {
    expect(aiConfidence(0.99, false, "expense")).toBe(0.89)
    expect(tierFor(aiConfidence(1, false, "expense"))).toBe("medium")
  })

  it("distrusts an account that points the wrong way", () => {
    expect(aiConfidence(0.9, true, "expense")).toBe(0.6)
    expect(aiConfidence(0.9, false, "income")).toBe(0.6)
    expect(aiConfidence(0.9, true, "income")).toBe(0.89)
  })

  it("handles junk confidence values", () => {
    expect(aiConfidence(Number.NaN, false, "expense")).toBe(0)
    expect(aiConfidence(-3, false, "expense")).toBe(0)
  })

  it("trusts history only after repeated, consistent approvals", () => {
    expect(historyAccount(undefined)).toBeNull()
    expect(historyAccount({ a: 1 })).toBeNull()
    expect(historyAccount({ a: 2 })).toBe("a")
    expect(historyAccount({ a: 2, b: 2 })).toBeNull()
    expect(historyAccount({ a: 3, b: 1 })).toBe("a")
  })
})
