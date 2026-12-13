import { describe, it, expect, vi } from "vitest"

vi.mock("./supabase", () => ({ supabase: {} }))

import { billingState, type Subscription } from "./billing"

const now = Date.parse("2026-12-13T12:00:00Z")
const sub = (days: number, more: Partial<Subscription> = {}): Subscription => ({
  status: "trialing",
  trial_ends_at: new Date(now + days * 86400000).toISOString(),
  is_early_customer: false,
  stripe_subscription_id: null,
  current_period_end: null,
  cancel_at_period_end: false,
  ...more,
})

describe("billing state", () => {
  it("counts down the trial and ends it", () => {
    expect(billingState(sub(24), now)).toEqual({ kind: "trial", daysLeft: 24 })
    expect(billingState(sub(7), now).kind).toBe("ending")
    expect(billingState(sub(0.5), now)).toEqual({ kind: "ending", daysLeft: 1 })
    expect(billingState(sub(-1), now).kind).toBe("ended")
  })

  it("leaves early customers and subscribers alone", () => {
    expect(billingState(sub(-40, { is_early_customer: true }), now).kind).toBe("early")
    expect(billingState(sub(-1, { status: "active", stripe_subscription_id: "s" }), now).kind).toBe("subscribed")
    expect(billingState(sub(-1, { status: "past_due", stripe_subscription_id: "s" }), now).kind).toBe("payment_failed")
    expect(billingState(sub(-1, { status: "canceled", stripe_subscription_id: "s" }), now).kind).toBe("ended")
  })
})
