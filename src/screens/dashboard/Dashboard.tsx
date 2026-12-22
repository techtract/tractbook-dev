import { useEffect, useState } from "react"
import { useNavigate, useLocation } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import BottomNav from "../../components/BottomNav"
import AppHeader from "../../components/AppHeader"
import { useAccount } from "../../hooks/useAccount"
import { getSetupProgress, type SetupFacts } from "../../lib/setupProgress"
import Daybook from "./Daybook"

function Chevron() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#6b7280" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  )
}

interface DashboardState {
  businessId?: string
  businessName?: string
  firstName?: string
  lastName?: string
  email?: string
  justCreated?: boolean
}

// The owner's dashboard is Daybook. This screen keeps the page frame and the "Set up your account"
// card for new accounts; everything else lives in Daybook.tsx.
export default function Dashboard() {
  const navigate = useNavigate()
  const location = useLocation()
  const state = (location.state as DashboardState) || {}
  const account = useAccount()
  const [setupFacts, setSetupFacts] = useState<SetupFacts | null>(null)

  useEffect(() => {
    loadSetupFacts()
  }, [])

  async function loadSetupFacts() {
    const { data: userData } = await supabase.auth.getUser()
    if (!userData.user) return

    const { data: membership } = await supabase
      .from("business_members")
      .select("business_id")
      .eq("user_id", userData.user.id)
      .eq("status", "active")
      .limit(1)
      .maybeSingle()
    if (!membership) return

    const id = membership.business_id
    const [{ count: expenseCount }, { count: invoiceCount }, { count: customerCount }, { count: estimateCount }, { data: biz }, { data: plan }] = await Promise.all([
      supabase.from("expenses").select("id", { count: "exact", head: true }).eq("business_id", id),
      supabase.from("invoices").select("id", { count: "exact", head: true }).eq("business_id", id),
      supabase.from("customers").select("id", { count: "exact", head: true }).eq("business_id", id),
      supabase.from("estimates").select("id", { count: "exact", head: true }).eq("business_id", id),
      supabase.from("businesses").select("stripe_account_id").eq("id", id).maybeSingle(),
      supabase.from("business_subscriptions").select("status, is_early_customer, stripe_subscription_id").eq("business_id", id).maybeSingle(),
    ])
    setSetupFacts({
      customers: customerCount || 0,
      documents: (estimateCount || 0) + (invoiceCount || 0),
      receipts: expenseCount || 0,
      paymentsConnected: !!biz?.stripe_account_id,
      cardSaved: !!plan && (plan.is_early_customer || (!!plan.stripe_subscription_id && plan.status !== "canceled")),
    })
  }

  const setup = setupFacts ? getSetupProgress(setupFacts) : null
  // Only greet by name when we really have one. The email prefix ("hr", "info") is not a name.
  const fullName = [state.firstName, state.lastName].filter(Boolean).join(" ") || (account.hasName ? account.fullName : "")

  const setupCard =
    setup && !setup.complete && setup.next ? (
      <button
        type="button"
        onClick={() => navigate(setup.next!.path)}
        className="w-full bg-[#fff4e8] border border-[#f6dfc4] rounded-2xl p-4 text-left md:p-5"
      >
        <div className="flex items-center justify-between mb-3">
          <div>
            <p className="font-semibold text-ink">Set up your account</p>
            <p className="text-sm text-body">
              {setup.percent}% complete &middot; Next: {setup.next.label}
            </p>
          </div>
          <Chevron />
        </div>
        <div
          role="progressbar"
          aria-label="Account setup progress"
          aria-valuenow={setup.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="w-full h-1.5 bg-[#e5e7eb] rounded-full overflow-hidden"
        >
          <div className="h-full bg-brand-success rounded-full" style={{ width: `${setup.percent}%` }} />
        </div>
      </button>
    ) : null

  return (
    <div className="h-screen glass-screen flex flex-col max-w-sm tb-wide md:max-w-none! mx-auto overflow-hidden">
      <div className="flex-1 overflow-y-auto px-5 pt-6 pb-28 md:px-0 md:pt-0 md:pb-0">
        <AppHeader />
        <Daybook firstName={fullName.split(" ")[0] || ""} topSlot={setupCard} />
      </div>
      <BottomNav active="dashboard" />
    </div>
  )
}
