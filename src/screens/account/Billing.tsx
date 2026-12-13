import { useEffect, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { useAccount } from "../../hooks/useAccount"
import { useSubscription } from "../../hooks/useSubscription"
import { billingState, longDate, openBilling, PLAN_PRICE, type Subscription } from "../../lib/billing"

function describe(sub: Subscription): { title: string; detail: string; action?: "billing-checkout" | "billing-portal"; label?: string } {
  const { kind, daysLeft } = billingState(sub)
  const ends = longDate(sub.trial_ends_at)
  if (kind === "early") return { title: "Early access", detail: "Your business uses Tractbook free. There is nothing to pay." }
  if (kind === "payment_failed") {
    return { title: "Payment didn't go through", detail: "Update your card to keep your subscription.", action: "billing-portal", label: "Update card" }
  }
  if (kind === "subscribed") {
    const next = sub.current_period_end ? longDate(sub.current_period_end) : ends
    const detail = sub.cancel_at_period_end
      ? `Cancelled. It stays active until ${next}.`
      : sub.status === "trialing"
        ? `Your card is saved. The first charge is on ${next}.`
        : `Renews on ${next}.`
    return { title: "Tractbook Business", detail, action: "billing-portal", label: "Manage card and receipts" }
  }
  if (kind === "ended") {
    return { title: "Your free trial has ended", detail: "Subscribe to carry on using Tractbook.", action: "billing-checkout", label: "Subscribe" }
  }
  return {
    title: "Free trial",
    detail: `${daysLeft} ${daysLeft === 1 ? "day" : "days"} left, until ${ends}. You won't be charged before then.`,
    action: "billing-checkout",
    label: "Add card",
  }
}

export default function Billing() {
  const navigate = useNavigate()
  const acct = useAccount()
  const [params] = useSearchParams()
  const justPaid = params.get("checkout") === "success"
  const justCancelled = params.get("cancelled") === "1"
  const { sub, loading, reload } = useSubscription(acct.businessId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canPay = acct.role === "owner" || acct.role === "admin"

  // Stripe confirms a few seconds after the person comes back, so look again for a little while
  const waiting = justPaid && !!sub && !sub.stripe_subscription_id
  const cancelling = justCancelled && !!sub && !sub.cancel_at_period_end && sub.status !== "canceled"
  useEffect(() => {
    if (!waiting && !cancelling) return
    let tries = 0
    const timer = setInterval(() => {
      reload()
      if (++tries >= 10) clearInterval(timer)
    }, 2000)
    return () => clearInterval(timer)
  }, [waiting, cancelling, reload])

  const view = sub ? describe(sub) : null

  async function go(which: "billing-checkout" | "billing-portal", action?: "cancel") {
    setBusy(true)
    setError(null)
    const problem = await openBilling(which, action)
    if (problem) {
      setError(problem)
      setBusy(false)
    }
  }

  return (
    <div className="max-w-sm mx-auto px-5 py-6">
      <button type="button" onClick={() => navigate("/dashboard")} className="text-sm font-semibold text-brand-blue mb-3">
        Back to dashboard
      </button>
      <h1 className="text-[22px] font-bold mb-4">Plan &amp; billing</h1>

      {justPaid && (
        <p role="status" className="rounded-xl border border-brand-success-line bg-brand-success-soft text-brand-success-dark px-4 py-3 text-sm mb-4">
          {waiting ? "Thank you. Confirming your payment details..." : "Thank you. You're subscribed."}
        </p>
      )}

      {justCancelled && (
        <p role="status" className="rounded-xl border border-border bg-white px-4 py-3 text-sm mb-4">
          {cancelling ? "Confirming your cancellation..." : "Your subscription is cancelled. You won't be charged again."}
        </p>
      )}

      {!view && (
        <p className="text-sm text-body">
          {loading || acct.loading ? "Loading your plan..." : "We couldn't find your plan. Please try again in a moment."}
        </p>
      )}

      {view && (
        <section className="rounded-2xl border border-border bg-white p-5">
          <h2 className="font-semibold text-lg mb-1">{view.title}</h2>
          <p className="text-sm text-body mb-4">{view.detail}</p>
          {sub && !sub.is_early_customer && <p className="text-sm font-semibold mb-4">{PLAN_PRICE}</p>}
          {view.action && !canPay && <p className="text-sm text-body">Only the business owner can manage payment.</p>}
          {view.action && canPay && (
            <button type="button" onClick={() => go(view.action!)} disabled={busy || waiting} className="w-full btn-glass btn-glass-primary disabled:opacity-60">
              {busy ? "Opening..." : view.label}
            </button>
          )}
          {canPay && sub && billingState(sub).kind === "subscribed" && !sub.cancel_at_period_end && (
            <button type="button" onClick={() => go("billing-portal", "cancel")} disabled={busy} className="w-full mt-3 text-sm font-semibold text-body underline disabled:opacity-60">
              Cancel subscription
            </button>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-[#b3312c]">{error}</p>}
        </section>
      )}
    </div>
  )
}
