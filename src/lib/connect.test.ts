import { describe, it, expect, vi } from "vitest"

vi.mock("./supabase", () => ({ supabase: {} }))

import { connectState } from "./connect"

describe("connectState", () => {
  it("tells apart not connected, unfinished, ready and unknown", () => {
    expect(connectState({ connected: false, ready: false })).toBe("not_connected")
    expect(connectState({ connected: true, ready: false })).toBe("unfinished")
    expect(connectState({ connected: true, ready: true })).toBe("ready")
    expect(connectState({ connected: true, ready: null })).toBe("connected")
  })
})
