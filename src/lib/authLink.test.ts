import { describe, expect, it } from "vitest"
import { readAuthLink } from "./authLink"

describe("email links", () => {
  it("tells a fresh verification from a used link", () => {
    expect(readAuthLink("#access_token=abc&type=signup")).toBe("verified")
    expect(readAuthLink("#error=access_denied&error_code=otp_expired")).toBe("expired")
  })
  it("stays quiet otherwise", () => {
    expect(readAuthLink("")).toBeNull()
    expect(readAuthLink("#access_token=abc&type=recovery")).toBeNull()
  })
})
