import { useEffect, useState } from "react"
import { useParams, useSearchParams } from "react-router-dom"
import PrintInvoice from "../sales/PrintInvoice"
import PrintEstimate from "../sales/PrintEstimate"

type Loaded = {
  type: "invoice" | "estimate"
  document: any
  customer: any
  business: any
  items: any[]
  paidTotal: number
  canPayOnline?: boolean
  estimateState?: "open" | "accepted" | "declined" | "converted" | "expired"
}

const FN = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`
const HEADERS = { "Content-Type": "application/json", apikey: import.meta.env.VITE_SUPABASE_ANON_KEY }

// Public page a customer opens from the email. No login.
// Invoices: read, print, pay online. Estimates: read, print, accept (typed name) or decline.
export default function PublicDocument() {
  const { type, token } = useParams<{ type: string; token: string }>()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [params] = useSearchParams()
  const [paying, setPaying] = useState(false)
  const [payError, setPayError] = useState<string | null>(null)
  const [paidConfirmed, setPaidConfirmed] = useState(false)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const justPaid = params.get("paid") === "1"

  // Estimate response
  const [acceptName, setAcceptName] = useState("")
  const [agree, setAgree] = useState(false)
  const [showDecline, setShowDecline] = useState(false)
  const [declineReason, setDeclineReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  // Customers open this on any screen: drop the phone-frame look used inside the app.
  useEffect(() => {
    document.body.classList.add("public-doc")
    return () => document.body.classList.remove("public-doc")
  }, [])

  useEffect(() => {
    async function load() {
      try {
        // Back from Stripe: let the server confirm the payment first, so this page shows the real status.
        if (justPaid && refreshKey === 0) {
          try {
            const r = await fetch(`${FN}/public-pay`, {
              method: "POST",
              headers: HEADERS,
              body: JSON.stringify({ token, confirm: true }),
            })
            const b = await r.json().catch(() => ({}))
            if (!r.ok) setConfirmError(b.detail || b.error || "Could not confirm the payment yet.")
            else if (b.paid) setPaidConfirmed(true)
          } catch {
            setConfirmError("Could not confirm the payment yet.")
          }
        }
        const res = await fetch(
          `${FN}/public-document?type=${encodeURIComponent(type || "")}&token=${encodeURIComponent(token || "")}`,
          { headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY } }
        )
        if (!res.ok) {
          setNotFound(true)
          return
        }
        setLoaded(await res.json())
      } catch {
        setNotFound(true)
      }
    }
    load()
  }, [type, token, justPaid, refreshKey])

  async function respond(action: "accept" | "decline") {
    setBusy(true)
    setActionError(null)
    try {
      const res = await fetch(`${FN}/public-estimate-action`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ token, action, name: acceptName.trim(), reason: declineReason.trim() }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setActionError(body.error || "Something went wrong. Please try again.")
        setBusy(false)
        return
      }
      setBusy(false)
      setShowDecline(false)
      setRefreshKey((k) => k + 1)
    } catch {
      setActionError("Something went wrong. Please try again.")
      setBusy(false)
    }
  }

  if (notFound) {
    return (
      <div className="min-h-screen flex items-center justify-center px-6 text-center">
        <p className="text-sm text-gray-500">This link is not valid, or the document is no longer available.</p>
      </div>
    )
  }
  if (!loaded) {
    return <div className="min-h-screen flex items-center justify-center"><p className="text-gray-500 text-sm">Loading...</p></div>
  }

  const total = Number(loaded.document?.total || 0)
  const currency = loaded.document?.currency || "CAD"

  // ---------------- Estimate ----------------
  if (loaded.type !== "invoice") {
    const state = loaded.estimateState || "open"
    const validUntil = loaded.document?.due_date
    const businessName = loaded.business?.name || "the business"
    const acceptedOn = loaded.document?.accepted_at ? new Date(loaded.document.accepted_at).toLocaleDateString() : ""
    const canAccept = acceptName.trim().length >= 2 && agree && !busy

    return (
      <>
        <div className="print:hidden max-w-[820px] mx-auto mt-4 px-4">
          {state === "accepted" && (
            <div className="rounded-xl bg-green-50 border border-green-200 text-green-800 text-sm px-4 py-3">
              Accepted{loaded.document?.accepted_by_name ? ` by ${loaded.document.accepted_by_name}` : ""}{acceptedOn ? ` on ${acceptedOn}` : ""}. Thank you! {businessName} has been notified.
            </div>
          )}
          {state === "declined" && (
            <div className="rounded-xl bg-gray-100 border border-gray-200 text-gray-700 text-sm px-4 py-3">
              You declined this estimate. If that was a mistake, please contact {businessName.replace(/\.+\s*$/, "")}.
            </div>
          )}
          {state === "converted" && (
            <div className="rounded-xl bg-blue-50 border border-blue-200 text-blue-800 text-sm px-4 py-3">
              {businessName} has already turned this estimate into an invoice.
            </div>
          )}
          {state === "expired" && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-sm px-4 py-3">
              This estimate expired on {validUntil}. Please contact {businessName} if you would like it renewed.
            </div>
          )}

          {state === "open" && (
            <div className="rounded-xl border border-gray-200 bg-white px-4 py-4">
              <div className="text-[15px] font-semibold">Accept this estimate</div>
              <p className="text-[13px] text-gray-500 mt-1">
                Total ${total.toFixed(2)} {currency}{validUntil ? ` · valid until ${validUntil}` : ""}
              </p>

              <label htmlFor="acc-name" className="block text-[13px] font-semibold mt-3 mb-1">Your full name</label>
              <input
                id="acc-name"
                type="text"
                value={acceptName}
                onChange={(e) => setAcceptName(e.target.value)}
                autoComplete="name"
                className="w-full min-h-[44px] rounded-lg border border-gray-300 px-3 text-[15px]"
              />
              <label className="flex items-start gap-2 mt-3 text-[13px] text-gray-700">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5" />
                <span>I accept this estimate from {businessName} for ${total.toFixed(2)} {currency}.</span>
              </label>

              {actionError && <p role="alert" className="text-sm text-red-600 mt-3">{actionError}</p>}

              <div className="flex flex-wrap gap-3 mt-4">
                <button
                  type="button"
                  onClick={() => respond("accept")}
                  disabled={!canAccept}
                  className="h-11 px-6 rounded-full bg-[#0d44da] text-white font-semibold disabled:opacity-50"
                >
                  {busy && !showDecline ? "Saving..." : "Accept estimate"}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowDecline((s) => !s); setActionError(null) }}
                  disabled={busy}
                  className="h-11 px-6 rounded-full border border-gray-300 text-gray-700 font-semibold disabled:opacity-50"
                >
                  Decline
                </button>
              </div>

              {showDecline && (
                <div className="mt-4 border-t border-gray-100 pt-4">
                  <label htmlFor="dec-reason" className="block text-[13px] font-semibold mb-1">Reason (optional)</label>
                  <textarea
                    id="dec-reason"
                    value={declineReason}
                    onChange={(e) => setDeclineReason(e.target.value)}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-[15px] h-20 resize-none"
                  />
                  <button
                    type="button"
                    onClick={() => respond("decline")}
                    disabled={busy}
                    className="mt-3 h-11 px-6 rounded-full bg-gray-800 text-white font-semibold disabled:opacity-50"
                  >
                    {busy ? "Saving..." : "Confirm decline"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        <PrintEstimate data={loaded} />
      </>
    )
  }

  // ---------------- Invoice ----------------
  const balance = Math.max(0, Math.round((total - Number(loaded.paidTotal || 0)) * 100) / 100)
  const isPaid = loaded.document?.status === "paid"
  const showPaid = isPaid || paidConfirmed

  async function pay() {
    setPaying(true)
    setPayError(null)
    try {
      const res = await fetch(`${FN}/public-pay`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ token }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.url) {
        setPayError(body.error || "Could not start the payment. Please try again.")
        setPaying(false)
        return
      }
      window.location.href = body.url
    } catch {
      setPayError("Could not start the payment. Please try again.")
      setPaying(false)
    }
  }

  return (
    <>
      {showPaid && (
        <div className="print:hidden max-w-[820px] mx-auto mt-4 px-4">
          <div className="rounded-xl bg-green-50 border border-green-200 text-green-800 text-sm px-4 py-3">
            {justPaid ? "Thank you! Your payment went through." : "This invoice has been paid in full. Thank you!"}
          </div>
        </div>
      )}
      {!showPaid && justPaid && (
        <div className="print:hidden max-w-[820px] mx-auto mt-4 px-4">
          <div className="rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-sm px-4 py-3">
            Thank you. We are confirming your payment. Please refresh this page in a moment.
          </div>
          {confirmError && <p className="text-xs text-gray-500 mt-2">Note for the business: {confirmError}</p>}
        </div>
      )}
      {loaded.canPayOnline && balance > 0 && (
        <div className="print:hidden max-w-[820px] mx-auto mt-4 px-4">
          <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] text-gray-500">Amount due</div>
              <div className="text-[20px] font-semibold">${balance.toFixed(2)} {currency}</div>
            </div>
            <button type="button" onClick={pay} disabled={paying} className="h-11 px-6 rounded-full bg-[#0d44da] text-white font-semibold disabled:opacity-50">
              {paying ? "Opening..." : "Pay now"}
            </button>
          </div>
          {payError && <p role="alert" className="text-sm text-red-600 mt-2">{payError}</p>}
        </div>
      )}
      <PrintInvoice data={loaded} />
    </>
  )
}
