import { supabase } from "./supabase"

export const PLAN_PRICE = "$19 CAD per month + tax"

export interface Subscription {
  status: string
  trial_ends_at: string
  is_early_customer: boolean
  stripe_subscription_id: string | null
  current_period_end: string | null
  cancel_at_period_end: boolean
}

export type BillingKind = "early" | "trial" | "ending" | "ended" | "subscribed" | "payment_failed"

const DAY = 86400000

// What to tell the business about its plan right now
export function billingState(sub: Subscription, now = Date.now()): { kind: BillingKind; daysLeft: number } {
  const daysLeft = Math.max(0, Math.ceil((new Date(sub.trial_ends_at).getTime() - now) / DAY))
  if (sub.is_early_customer) return { kind: "early", daysLeft }
  if (sub.stripe_subscription_id && sub.status === "past_due") return { kind: "payment_failed", daysLeft }
  if (sub.stripe_subscription_id && (sub.status === "trialing" || sub.status === "active")) {
    return { kind: "subscribed", daysLeft }
  }
  if (daysLeft === 0) return { kind: "ended", daysLeft }
  return { kind: daysLeft <= 7 ? "ending" : "trial", daysLeft }
}

export const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" })

// Sends the owner to Stripe's payment page, or to their billing page there.
// Returns a message to show if it couldn't.
export async function openBilling(
  which: "billing-checkout" | "billing-portal",
  action?: "cancel",
): Promise<string | null> {
  const fallback = "We couldn't open the payment page. Please try again."
  const { data, error } = await supabase.functions.invoke(which, action ? { body: { action } } : undefined)
  if (error) {
    try {
      const body = await (error as { context?: Response }).context?.json()
      return body?.error || fallback
    } catch {
      return fallback
    }
  }
  if (!data?.url) return fallback
  window.location.assign(data.url)
  return null
}
