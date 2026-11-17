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
}

// Public page a customer opens from the email. No login. Read-only, printable.
export default function PublicDocument() {
  const { type, token } = useParams<{ type: string; token: string }>()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [params] = useSearchParams()
  const [paying, setPaying] = useState(false)
  const [payError, setPayError] = useState<string | null>(null)
  const justPaid = params.get("paid") === "1"

  // Customers open this on any screen: drop the phone-frame look used inside the app.
  useEffect(() => {
    document.body.classList.add("public-doc")
    return () => document.body.classList.remove("public-doc")
  }, [])

  const [confirmError, setConfirmError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      try {
        // Back from Stripe: let the server confirm the payment first, so this page shows the real status.
        if (justPaid) {
          try {
            const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/public-pay`, {
              method: "POST",
              headers: { "Content-Type": "application/json", apikey: import.meta.env.VITE_SUPABASE_ANON_KEY },
              body: JSON.stringify({ token, confirm: true }),
            })
            if (!r.ok) {
              const b = await r.json().catch(() => ({}))
              setConfirmError(b.detail || b.error || "Could not confirm the payment yet.")
            }
          } catch {
            setConfirmError("Could not confirm the payment yet.")
          }
        }
        const res = await fetch(
          `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/public-document?type=${encodeURIComponent(type || "")}&token=${encodeURIComponent(token || "")}`,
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
  }, [type, token, justPaid])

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
  if (loaded.type !== "invoice") return <PrintEstimate data={loaded} />

  const total = Number(loaded.document?.total || 0)
  const balance = Math.max(0, Math.round((total - Number(loaded.paidTotal || 0)) * 100) / 100)
  const currency = loaded.document?.currency || "CAD"

  async function pay() {
    setPaying(true)
    setPayError(null)
    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/public-pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: import.meta.env.VITE_SUPABASE_ANON_KEY },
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
      {justPaid && (
        <div className="print:hidden max-w-[820px] mx-auto mt-4 px-4">
          <div className="rounded-xl bg-green-50 border border-green-200 text-green-800 text-sm px-4 py-3">
            Thank you! Your payment went through.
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
