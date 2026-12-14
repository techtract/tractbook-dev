import { useEffect, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import StepProgress from "./StepProgress"

const PRICE = "$19"

const INCLUDED = [
  "Estimates, invoices and payment records",
  "Receipt and bill scanning",
  "Bank feed and statement import",
  "Books, journal entries and reports",
  "Klara bookkeeper and reminders",
  "Invite your accountant",
]

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" })

export default function ChoosePlan() {
  const navigate = useNavigate()
  const location = useLocation()
  const [trialEnds, setTrialEnds] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)

  useEffect(() => {
    if (!opening) return
    const timer = setTimeout(() => navigate("/dashboard", { state: location.state }), 800)
    return () => clearTimeout(timer)
  }, [opening, navigate, location.state])

  // The trial is created by the database along with the business; this screen only reads the end date.
  // If it can't be read, the screen still works and just leaves the date out.
  useEffect(() => {
    let active = true
    async function load() {
      const businessId = (location.state as { businessId?: string } | null)?.businessId
      if (!businessId) return
      const { data } = await supabase
        .from("business_subscriptions")
        .select("trial_ends_at, is_early_customer")
        .eq("business_id", businessId)
        .maybeSingle()
      if (active && data && !data.is_early_customer) setTrialEnds(data.trial_ends_at as string)
    }
    load()
    return () => {
      active = false
    }
  }, [location.state])

  if (opening) {
    return (
      <div role="status" className="tb-auth min-h-screen flex flex-col items-center justify-center gap-4 px-6 text-center">
        <span aria-hidden className="w-10 h-10 rounded-full border-4 border-gray-300 border-t-blue-600 animate-spin" />
        <p className="text-sm text-gray-500">Setting up your dashboard...</p>
      </div>
    )
  }

  return (
    <div className="tb-auth min-h-screen flex flex-col justify-center px-6 py-10 max-w-sm mx-auto">
      <StepProgress current={7} total={7} />
      <h1 className="text-2xl font-bold mb-1">Start your free trial</h1>
      <p className="text-gray-500 text-sm mb-6">30 days, everything included.</p>

      <section className="border-2 border-blue-600 rounded-xl p-5 mb-5">
        <h2 className="font-semibold text-gray-900 mb-2">Tractbook Business</h2>
        <p className="mb-4">
          <span className="text-4xl font-bold">{PRICE}</span>{" "}
          <span className="text-sm text-gray-500">CAD per month + tax, after the trial</span>
        </p>
        <ul className="space-y-2">
          {INCLUDED.map((item) => (
            <li key={item} className="flex items-start gap-2 text-sm">
              <span aria-hidden="true" className="text-brand-success-dark font-bold">✓</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </section>

      <button
        type="button"
        onClick={() => setOpening(true)}
        className="w-full btn-glass btn-glass-primary"
      >
        Start free trial
      </button>
      <p className="text-center text-xs text-gray-500 mt-3">
        No card needed now.{trialEnds && ` Your free trial runs until ${longDate(trialEnds)}.`}
      </p>
    </div>
  )
}
