import { useState } from "react"
import { useLocation } from "react-router-dom"
import { useAccount } from "../../hooks/useAccount"
import { useSubscription } from "../../hooks/useSubscription"
import { billingState, openBilling, PLAN_PRICE } from "../../lib/billing"

const today = () => new Date().toDateString()

function wasDismissed(key: string) {
  try {
    return localStorage.getItem(key) === today()
  } catch {
    return false
  }
}

// Trial banner and popups, shown to the owner or an admin.
export default function TrialNotice() {
  const { pathname } = useLocation()
  const acct = useAccount()
  const canPay = acct.role === "owner" || acct.role === "admin"
  const { sub } = useSubscription(canPay ? acct.businessId : null, pathname)
  const [closed, setClosed] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!canPay || !sub) return null
  const { kind, daysLeft } = billingState(sub)
  if (kind === "early" || kind === "subscribed") return null

  // During the trial the notice stays on the dashboard. Once it ends, or a payment fails, it shows everywhere.
  const onDashboard = pathname === "/dashboard"
  if ((kind === "trial" || kind === "ending") && !onDashboard) return null
  if (pathname === "/billing" || pathname.endsWith("/print")) return null

  const days = `${daysLeft} ${daysLeft === 1 ? "day" : "days"}`
  const view = {
    trial: { tone: "bg-[#eef2fe] border-[#c9d6fb]", text: `Free trial: ${days} left. Everything is included.`, action: "Add card" },
    ending: { tone: "bg-[#fff6e5] border-[#f2d59a]", text: `${days} left in your free trial.`, action: "Add card" },
    ended: { tone: "bg-[#fdeeee] border-[#f1c4c4]", text: "Your free trial has ended.", action: "Subscribe" },
    payment_failed: { tone: "bg-[#fdeeee] border-[#f1c4c4]", text: "Your last payment didn't go through.", action: "Update card" },
  }[kind]

  async function go() {
    setBusy(true)
    setError(null)
    const problem = await openBilling(kind === "payment_failed" ? "billing-portal" : "billing-checkout")
    if (problem) {
      setError(problem)
      setBusy(false)
    }
  }

  // One popup a day at most: in the last 3 days, and after the trial ends
  const popupKey = `tb.trial.popup.${acct.businessId}.${kind}`
  const showPopup =
    onDashboard && closed !== popupKey && !wasDismissed(popupKey) &&
    (kind === "ended" || (kind === "ending" && daysLeft <= 3))

  function dismiss() {
    try {
      localStorage.setItem(popupKey, today())
    } catch {
      // blocked storage: it just shows again next time
    }
    setClosed(popupKey)
  }

  return (
    <div className="print:hidden mb-4 px-4 md:px-0 pt-3 md:pt-0">
      <div role="status" className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${view.tone}`}>
        <span className="font-semibold">{view.text}</span>
        <button type="button" onClick={go} disabled={busy} className="rounded-lg bg-brand-blue px-4 h-10 text-white font-semibold disabled:opacity-60">
          {view.action}
        </button>
        {error && <p role="alert" className="w-full text-[#b3312c]">{error}</p>}
      </div>

      {showPopup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-[rgba(0,10,58,0.55)]">
          <div role="dialog" aria-modal="true" aria-labelledby="trial-popup-title" className="w-full max-w-[440px] rounded-2xl bg-white p-7 text-black">
            <h2 id="trial-popup-title" className="text-[22px] font-bold mb-2">
              {kind === "ended" ? "Your free trial has ended" : `Your trial ends in ${days}`}
            </h2>
            <p className="text-[15px] text-body mb-4">
              {kind === "ended"
                ? "Your records are safe. Subscribe to carry on using Tractbook."
                : "Add a card now to carry on without a break. You won't be charged until your trial ends."}
            </p>
            <p className="text-[15px] mb-5">{PLAN_PRICE}. Cancel any time.</p>
            <button type="button" onClick={go} disabled={busy} className="w-full h-11 rounded-lg bg-brand-blue text-white font-semibold mb-2 disabled:opacity-60">
              {view.action}
            </button>
            <button type="button" onClick={dismiss} className="w-full h-11 rounded-lg border border-brand-blue text-brand-blue font-semibold">
              {kind === "ended" ? "View my records" : "Remind me later"}
            </button>
            {error && <p role="alert" className="mt-3 text-sm text-[#b3312c]">{error}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
