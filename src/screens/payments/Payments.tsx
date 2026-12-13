import { useCallback, useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import AppHeader from "../../components/AppHeader"
import BottomNav from "../../components/BottomNav"
import { useAccount } from "../../hooks/useAccount"
import { supabase } from "../../lib/supabase"
import { connectState, loadConnectStatus, openConnect, type ConnectState, type ConnectStatus } from "../../lib/connect"

const CARD: Record<ConnectState, { title: string; detail: string; button: string }> = {
  not_connected: {
    title: "Get paid online",
    detail: "Connect Stripe so your customers can pay your invoices by card. The money goes to your bank account.",
    button: "Connect with Stripe",
  },
  unfinished: {
    title: "Finish your Stripe setup",
    detail: "Stripe still needs some details before your customers can pay you.",
    button: "Finish setup",
  },
  ready: {
    title: "You can accept payments",
    detail: "Your customers can pay invoices by card from the link you send them.",
    button: "Manage Stripe account",
  },
  connected: {
    title: "Stripe connected",
    detail: "You can update your details or continue verification any time.",
    button: "Manage Stripe account",
  },
}

interface Received {
  id: string
  amount: number
  method: string | null
  payment_date: string
  invoices: {
    id: string
    invoice_number: string
    currency: string | null
    customers: { name: string } | null
  }
}

// "2027-01-12" must stay 12 January wherever it is read
const day = (d: string) =>
  new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" })

export default function Payments() {
  const navigate = useNavigate()
  const acct = useAccount()
  const canManage = acct.role === "owner" || acct.role === "admin"
  const [status, setStatus] = useState<ConnectStatus | null>(null)
  const [received, setReceived] = useState<Received[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const check = useCallback(async () => {
    const result = await loadConnectStatus()
    setStatus(result.status)
    setError(result.problem)
  }, [])

  useEffect(() => {
    if (canManage) check()
  }, [canManage, check])

  useEffect(() => {
    if (!acct.businessId) return
    supabase
      .from("payments")
      .select("id, amount, method, payment_date, invoices!inner(id, invoice_number, currency, business_id, customers(name))")
      .eq("invoices.business_id", acct.businessId)
      .order("payment_date", { ascending: false })
      .limit(50)
      .then(({ data, error: readError }) => {
        if (readError) console.error("Payments: could not load payments", readError)
        setReceived(readError ? null : ((data || []) as unknown as Received[]))
      })
  }, [acct.businessId])

  async function go() {
    setBusy(true)
    setError(null)
    const problem = await openConnect()
    if (problem) {
      setError(problem)
      setBusy(false)
    }
  }

  const view = status ? CARD[connectState(status)] : null

  return (
    <div className="h-screen glass-screen flex flex-col max-w-sm tb-wide mx-auto overflow-hidden">
      <div className="flex-1 overflow-y-auto px-5 pt-6 pb-28">
        <AppHeader />
        <h1 className="text-[22px] font-bold mb-4 md:text-[28px]">Payments</h1>

        <section className="rounded-2xl border border-border bg-white p-5 mb-5 md:max-w-2xl">
          {!canManage && !acct.loading ? (
            <p className="text-sm text-body">Only the business owner can set up online payments.</p>
          ) : view ? (
            <>
              <h2 className="font-semibold text-lg mb-1">{view.title}</h2>
              <p className="text-sm text-body mb-4">{view.detail}</p>
              <button type="button" onClick={go} disabled={busy} className="w-full btn-glass btn-glass-primary disabled:opacity-60">
                {busy ? "Opening..." : view.button}
              </button>
            </>
          ) : error ? (
            <button type="button" onClick={check} className="text-sm font-semibold text-brand-blue">
              Try again
            </button>
          ) : (
            <p className="text-sm text-body">Checking your Stripe account...</p>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-[#b3312c]">{error}</p>}
        </section>

        <h2 className="font-semibold text-lg mb-3">Invoice payments received</h2>
        {received === null ? (
          <p className="text-sm text-body">Loading payments...</p>
        ) : received.length === 0 ? (
          <p className="text-sm text-body">No payments yet. They appear here when an invoice is paid.</p>
        ) : (
          <ul className="rounded-2xl border border-border bg-white divide-y divide-border md:max-w-2xl">
            {received.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/invoices/${p.invoices.id}`)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink truncate">
                      {p.invoices.customers?.name || "Customer"}
                    </span>
                    <span className="block text-xs text-body">
                      {p.invoices.invoice_number} &middot; {day(p.payment_date)}
                      {p.method ? ` · ${p.method.replace(/_/g, " ")}` : ""}
                    </span>
                  </span>
                  <span className="text-sm font-semibold text-ink whitespace-nowrap">
                    ${Number(p.amount).toFixed(2)} {p.invoices.currency || "CAD"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <BottomNav active="payments" />
    </div>
  )
}
