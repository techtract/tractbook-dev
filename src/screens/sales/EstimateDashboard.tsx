import AppHeader from "../../components/AppHeader"
import { useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import BottomNav from "../../components/BottomNav"
import { estimateStatusInfo } from "../../lib/documentStatus"
import { PAGE_SIZE, Pager, ROW, StatusPill, TABLE_WRAP, TD, TH, paginate, toneFor } from "../../components/ui/TableBits"

interface EstimateRow {
  id: string
  estimate_number: string
  status: string
  due_date: string | null
  total: number
  estimate_date: string
  customer_name: string
  business_line_category: string | null
}

type Filter = "all" | "draft" | "sent" | "accepted"

export default function EstimateDashboard() {
  const navigate = useNavigate()
  const [estimates, setEstimates] = useState<EstimateRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>("all")
  const [showKlaraBanner, setShowKlaraBanner] = useState(true)
  const [classifyingId, setClassifyingId] = useState<string | null>(null)
  const [page, setPage] = useState(0)

  useEffect(() => {
    loadEstimates()
  }, [])

  async function loadEstimates() {
    setLoading(true)
    setError(null)

    const { data: userData } = await supabase.auth.getUser()
    if (!userData.user) {
      setError("You must be signed in to view estimates.")
      setLoading(false)
      return
    }

    const { data: membership } = await supabase
      .from("business_members")
      .select("business_id")
      .eq("user_id", userData.user.id)
      .eq("status", "active")
      .limit(1)
      .maybeSingle()

    if (!membership) {
      setError("No business found for this account.")
      setLoading(false)
      return
    }

    const { data, error: fetchError } = await supabase
      .from("estimates")
      .select("id, estimate_number, status, due_date, total, estimate_date, business_line_category, customers(name)")
      .eq("business_id", membership.business_id)
      .order("created_at", { ascending: false })

    if (fetchError) {
      setError(fetchError.message)
      setLoading(false)
      return
    }

    const rows: EstimateRow[] = (data || []).map((row: any) => ({
      id: row.id,
      estimate_number: row.estimate_number,
      status: row.status,
      due_date: row.due_date,
      total: row.total,
      estimate_date: row.estimate_date,
      customer_name: row.customers?.name || "Unknown customer",
      business_line_category: row.business_line_category,
    }))

    setEstimates(rows)
    setLoading(false)
  }

  async function classifyEstimate(id: string, e: React.MouseEvent) {
    e.stopPropagation()
    setClassifyingId(id)
    const { data, error: fnError } = await supabase.functions.invoke("classify-estimate", {
      body: { estimate_id: id },
    })
    setClassifyingId(null)

    if (fnError || !data?.category) {
      setError("Could not classify this estimate. Try again.")
      return
    }

    setEstimates((prev) =>
      prev.map((e2) => (e2.id === id ? { ...e2, business_line_category: data.category } : e2))
    )
  }

  const filtered = estimates.filter((e) => filter === "all" || e.status === filter)

  const draftTotal = estimates.filter((e) => e.status === "draft").reduce((s, e) => s + e.total, 0)
  const sentTotal = estimates.filter((e) => e.status === "sent").reduce((s, e) => s + e.total, 0)
  const acceptedTotal = estimates.filter((e) => e.status === "accepted").reduce((s, e) => s + e.total, 0)

  const expiringSoonCount = estimates.filter((e) => {
    if (e.status !== "sent" || !e.due_date) return false
    const info = estimateStatusInfo(e.status, e.due_date)
    return info.state === "expiring" || info.state === "expired"
  }).length

  return (
    <div className="h-screen glass-screen flex flex-col max-w-sm tb-wide mx-auto overflow-hidden">
      <div className="flex-1 overflow-y-auto px-6 pt-6 pb-28">
      <AppHeader />

      <div className="flex gap-1 mb-4 border-b border-gray-200">
        <button className="flex-1 text-center py-2 text-xs font-semibold text-blue-700 border-b-2 border-blue-700">
          Estimates
        </button>
        <button
          onClick={() => navigate("/invoices")}
          className="flex-1 text-center py-2 text-xs font-semibold text-gray-500"
        >
          Invoices
        </button>
        <button
          onClick={() => navigate("/customers")}
          className="flex-1 text-center py-2 text-xs font-semibold text-gray-500"
        >
          Customers
        </button>
        <button
          onClick={() => navigate("/business")}
          className="flex-1 text-center py-2 text-xs font-semibold text-gray-500"
        >
          Business
        </button>
      </div>

      {showKlaraBanner && expiringSoonCount > 0 && (
        <div className="mb-4 p-3 bg-brand-success-soft border border-brand-success-line rounded-lg">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-bold flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-full bg-blue-600 inline-block" /> Klara suggests
            </span>
            <button onClick={() => setShowKlaraBanner(false)} className="text-gray-400 text-sm">
              &times;
            </button>
          </div>
          <p className="text-xs text-gray-700">
            {expiringSoonCount} estimate{expiringSoonCount > 1 ? "s" : ""} expiring or expired —{" "}
            <span className="text-blue-700 font-semibold">send reminders now</span> before they lapse.
          </p>
        </div>
      )}

      <div className="md:flex md:items-end md:justify-between md:mb-5">
        <div>
          <h2 className="text-xl font-bold mb-1 md:text-[26px]">Estimates</h2>
          <p className="text-xs text-gray-500 mb-3 md:text-[14px] md:mb-0">Estimates at a glance</p>
        </div>
        <button
          onClick={() => navigate("/estimates/new")}
          className="hidden md:inline-flex btn-glass btn-glass-success"
        >
          + Create estimate
        </button>
      </div>

      <div className="flex gap-2 overflow-x-auto mb-4 pb-1 md:grid md:grid-cols-4 md:gap-4 md:overflow-visible md:mb-6">
        <button
          onClick={() => navigate("/estimates/new")}
          className="shrink-0 w-28 border border-dashed border-gray-300 rounded-xl p-3 flex flex-col items-center justify-center gap-1 md:w-auto md:min-h-[96px] md:bg-white"
        >
          <span className="text-blue-700 text-lg font-bold">+</span>
          <span className="text-[11px] font-semibold text-gray-600 text-center md:text-[13px]">New estimate</span>
        </button>
        <div className="shrink-0 w-28 border border-gray-200 border-t-4 border-t-[#74b66c] rounded-xl p-3 md:w-auto md:p-4 md:bg-white">
          <p className="text-[10px] font-semibold text-gray-500 uppercase mb-1 md:text-[12px]">Draft</p>
          <p className="text-sm font-bold md:text-[24px]">${draftTotal.toFixed(2)}</p>
        </div>
        <div className="shrink-0 w-28 border border-gray-200 border-t-4 border-t-[#52b846] rounded-xl p-3 md:w-auto md:p-4 md:bg-white">
          <p className="text-[10px] font-semibold text-gray-500 uppercase mb-1 md:text-[12px]">Sent</p>
          <p className="text-sm font-bold md:text-[24px]">${sentTotal.toFixed(2)}</p>
        </div>
        <div className="shrink-0 w-28 border border-gray-200 border-t-4 border-t-[#002df8] bg-blue-50 rounded-xl p-3 md:w-auto md:p-4">
          <p className="text-[10px] font-semibold text-gray-500 uppercase mb-1 md:text-[12px]">Accepted</p>
          <p className="text-sm font-bold md:text-[24px]">${acceptedTotal.toFixed(2)}</p>
        </div>
      </div>

      <div className="flex gap-2 mb-4">
        {(["all", "draft", "sent", "accepted"] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => { setFilter(f); setPage(0) }}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${
              filter === f
                ? "bg-gray-900 text-white border-gray-900"
                : "border-gray-300 text-gray-700"
            }`}
          >
            {f.charAt(0).toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>

      <button
        onClick={() => navigate("/estimates/new")}
        className="w-full mb-5 btn-glass btn-glass-success min-h-11 md:hidden"
      >
        + Create estimate
      </button>

      {error && <p className="text-red-500 text-sm mb-4">{error}</p>}

      {loading ? (
        <p className="text-gray-500 text-sm">Loading estimates...</p>
      ) : filtered.length === 0 ? (
        <div className="text-center py-12">
          <p className="text-gray-500 text-sm mb-1">
            {estimates.length === 0 ? "No estimates yet." : "No estimates match this filter."}
          </p>
          {estimates.length === 0 && (
            <p className="text-gray-400 text-xs">Create your first estimate to get started.</p>
          )}
        </div>
      ) : (
        <>
        <div className={TABLE_WRAP}>
          <table className="w-full">
            <thead>
              <tr>
                <th className={TH}>Date</th>
                <th className={TH}>No.</th>
                <th className={TH}>Customer</th>
                <th className={`${TH} text-right`}>Amount</th>
                <th className={TH}>Status</th>
                <th className={TH}>Category</th>
                <th className={`${TH} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody>
              {paginate(filtered, page, PAGE_SIZE).map((e) => {
                const info = estimateStatusInfo(e.status, e.due_date)
                return (
                  <tr key={e.id} onClick={() => navigate(`/estimates/${e.id}`)} className={ROW}>
                    <td className={`${TD} whitespace-nowrap`}>{e.estimate_date}</td>
                    <td className={`${TD} whitespace-nowrap`}>{e.estimate_number}</td>
                    <td className={`${TD} font-semibold`}>{e.customer_name}</td>
                    <td className={`${TD} text-right font-semibold whitespace-nowrap`}>${e.total.toFixed(2)}</td>
                    <td className={TD}><StatusPill tone={toneFor(info.state, info.text)}>{info.text}</StatusPill></td>
                    <td className={TD}>
                      {e.business_line_category ? (
                        <span className="text-[12px] font-semibold bg-blue-50 text-blue-700 px-2.5 py-0.5 rounded-full">{e.business_line_category}</span>
                      ) : (
                        <button
                          onClick={(ev) => classifyEstimate(e.id, ev)}
                          disabled={classifyingId === e.id}
                          className="text-[13px] font-semibold text-blue-700 disabled:text-gray-400"
                        >
                          {classifyingId === e.id ? "Classifying..." : "Classify with Klara"}
                        </button>
                      )}
                    </td>
                    <td className={`${TD} text-right`}>
                      <span className="text-[13px] font-semibold text-blue-700">View / Edit</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <Pager page={page} pageSize={PAGE_SIZE} total={filtered.length} onPage={setPage} />
        <div className="space-y-2 md:hidden">
          {filtered.map((e) => {
            const info = estimateStatusInfo(e.status, e.due_date)
            return (
              <div
                key={e.id}
                onClick={() => navigate(`/estimates/${e.id}`)}
                className="border border-gray-200 rounded-lg px-4 py-3 cursor-pointer active:bg-gray-50"
              >
                <div className="flex justify-between items-start mb-1">
                  <span className="font-semibold text-gray-900 text-sm">{e.customer_name}</span>
                  <span className="font-bold text-gray-900 text-sm">${e.total.toFixed(2)}</span>
                </div>
                <div className="flex justify-between items-center mb-2">
                  <span className="text-xs text-gray-400">
                    No. {e.estimate_number} &middot; {e.estimate_date}
                  </span>
                  <span className={`text-xs font-semibold ${info.className}`}>{info.text}</span>
                </div>
                <div className="flex items-center justify-between">
                  {e.business_line_category ? (
                    <span className="text-[11px] font-semibold bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full">
                      {e.business_line_category}
                    </span>
                  ) : (
                    <button
                      onClick={(ev) => classifyEstimate(e.id, ev)}
                      disabled={classifyingId === e.id}
                      className="text-[11px] font-semibold text-blue-700 disabled:text-gray-400"
                    >
                      {classifyingId === e.id ? "Classifying..." : "Classify with Klara"}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
        </>
      )}
      </div>
      <BottomNav active="sales" />
    </div>
  )
}




