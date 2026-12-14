import AppHeader from "../../components/AppHeader"
import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import BottomNav from "../../components/BottomNav"
import { estimateStatusInfo } from "../../lib/documentStatus"
import { PAGE_SIZE, Pager, ROW, StatusPill, TABLE_WRAP, TD, TH, paginate, toneFor } from "../../components/ui/TableBits"
import { DateRangeControl, ProgressStrip, SearchBox, SortControl, SortTH, StatCard, ToolbarButton } from "../../components/ui/ListBits"
import ClearFiltersButton from "../../components/ui/ClearFiltersButton"
import { type CustomDates, type DateRange, type Sort, downloadCsv, inDateRange, money, printTable, sortRows } from "../../lib/listTools"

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

type Filter = "all" | "draft" | "sent" | "accepted" | "declined" | "expired" | "converted"

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "sent", label: "Sent" },
  { value: "accepted", label: "Accepted" },
  { value: "declined", label: "Declined" },
  { value: "expired", label: "Expired" },
  { value: "converted", label: "Converted" },
]

/** The state a row belongs to for filtering. "Expiring soon" is still a sent estimate. */
function stateOf(e: EstimateRow): string {
  const info = estimateStatusInfo(e.status, e.due_date)
  return info.state === "expiring" ? "sent" : info.state
}

export default function EstimateDashboard() {
  const navigate = useNavigate()
  const [estimates, setEstimates] = useState<EstimateRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>("all")
  const [search, setSearch] = useState("")
  const [range, setRange] = useState<DateRange>("all")
  const [custom, setCustom] = useState<CustomDates>({ from: "", to: "" })
  const [sort, setSort] = useState<Sort>({ key: "added", dir: "desc" })
  const [selected, setSelected] = useState<Set<string>>(new Set())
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

  // Everything below the date range: the cards and chip counts follow the range, the table also follows chip and search.
  const inRange = useMemo(() => estimates.filter((e) => inDateRange(e.estimate_date, range, new Date(), custom)), [estimates, range, custom])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const matching = inRange.filter((e) => {
      if (filter !== "all" && stateOf(e) !== filter) return false
      if (!q) return true
      const info = estimateStatusInfo(e.status, e.due_date)
      return (
        e.customer_name.toLowerCase().includes(q) ||
        e.estimate_number.toLowerCase().includes(q) ||
        info.text.toLowerCase().includes(q) ||
        (e.business_line_category || "").toLowerCase().includes(q) ||
        e.total.toFixed(2).includes(q)
      )
    })
    return sortRows(matching, sort, {
      date: (r) => r.estimate_date,
      number: (r) => r.estimate_number,
      customer: (r) => r.customer_name,
      amount: (r) => r.total,
    })
  }, [inRange, filter, search, sort])

  function chooseSort(s: Sort) {
    setSort(s)
    setPage(0)
  }

  const sum = (state: string) => inRange.filter((e) => stateOf(e) === state).reduce((s, e) => s + e.total, 0)
  const count = (state: string) => inRange.filter((e) => stateOf(e) === state).length
  const allTotal = inRange.reduce((s, e) => s + e.total, 0)
  const share = (state: string) => (allTotal > 0 ? sum(state) / allTotal : 0)

  // Win rate: of the estimates that have a final answer, how many said yes (accepted, or already turned into an invoice).
  const won = count("accepted") + count("converted")
  const decided = won + count("declined") + count("expired")

  const expiringSoonCount = estimates.filter((e) => {
    if (e.status !== "sent" || !e.due_date) return false
    const info = estimateStatusInfo(e.status, e.due_date)
    return info.state === "expiring" || info.state === "expired"
  }).length

  const selectedRows = filtered.filter((e) => selected.has(e.id))
  const actionRows = selectedRows.length > 0 ? selectedRows : filtered
  const allFilteredSelected = filtered.length > 0 && filtered.every((e) => selected.has(e.id))

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setSelected(allFilteredSelected ? new Set() : new Set(filtered.map((e) => e.id)))
  }

  function chooseFilter(f: Filter) {
    setFilter((cur) => (cur === f ? "all" : f))
    setPage(0)
  }

  const tableRows = (rows: EstimateRow[]) =>
    rows.map((e) => [
      e.estimate_date,
      e.estimate_number,
      e.customer_name,
      e.total.toFixed(2),
      estimateStatusInfo(e.status, e.due_date).text,
      e.due_date || "",
      e.business_line_category || "",
    ])
  const HEADERS = ["Date", "No.", "Customer", "Amount", "Status", "Valid until", "Category"]

  function handlePrint() {
    const total = actionRows.reduce((s, e) => s + e.total, 0)
    const ok = printTable(
      "Estimates",
      `${actionRows.length} estimate${actionRows.length === 1 ? "" : "s"} · total ${money(total)} · printed ${new Date().toLocaleDateString()}`,
      HEADERS,
      tableRows(actionRows).map((r) => [r[0], r[1], r[2], `$${r[3]}`, r[4], r[5], r[6]]),
      [3]
    )
    if (!ok) setError("Your browser blocked the print window. Allow pop-ups for this site and try again.")
  }

  function handleExport() {
    downloadCsv(`estimates-${new Date().toISOString().slice(0, 10)}.csv`, HEADERS, tableRows(actionRows))
  }

  return (
    <div className="h-screen glass-screen flex flex-col max-w-sm tb-wide mx-auto overflow-hidden">
      <div className="flex-1 overflow-y-auto px-6 pt-6 pb-28">
      <AppHeader />

      {/* Phones only: from tablet width up the left menu has these links */}
      <div className="flex gap-1 mb-4 border-b border-gray-200 md:hidden">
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

      <div className="flex gap-2 overflow-x-auto mb-4 pb-1 md:grid md:grid-cols-3 lg:grid-cols-6 md:gap-4 md:overflow-visible md:mb-6">
        <button
          onClick={() => navigate("/estimates/new")}
          className="shrink-0 w-28 border border-dashed border-gray-300 rounded-xl p-3 flex flex-col items-center justify-center gap-1 md:w-auto md:min-h-[96px] md:bg-white"
        >
          <span className="text-blue-700 text-lg font-bold">+</span>
          <span className="text-[11px] font-semibold text-gray-600 text-center md:text-[13px]">New estimate</span>
        </button>
        <StatCard label="Draft" amount={sum("draft")} count={count("draft")} share={share("draft")} color="#969696" active={filter === "draft"} onClick={() => chooseFilter("draft")} />
        <StatCard label="Sent" amount={sum("sent")} count={count("sent")} share={share("sent")} color="#e5a000" active={filter === "sent"} onClick={() => chooseFilter("sent")} />
        <StatCard label="Accepted" amount={sum("accepted")} count={count("accepted")} share={share("accepted")} color="#52b846" active={filter === "accepted"} onClick={() => chooseFilter("accepted")} />
        <StatCard label="Declined" amount={sum("declined")} count={count("declined")} share={share("declined")} color="#bb433e" active={filter === "declined"} onClick={() => chooseFilter("declined")} />
        <StatCard label="Expired" amount={sum("expired")} count={count("expired")} share={share("expired")} color="#7a7a7a" active={filter === "expired"} onClick={() => chooseFilter("expired")} />
      </div>

      {decided > 0 && (
        <ProgressStrip
          title="Win rate"
          share={won / decided}
          color="#52b846"
          caption={`${won} of ${decided} estimates with a final answer were accepted or turned into invoices.`}
        />
      )}

      <div className="flex flex-wrap gap-2 mb-3">
        <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(0) }} placeholder="Search customer, number, status or amount" />
        <DateRangeControl
          range={range}
          custom={custom}
          onRange={(r) => { setRange(r); setPage(0) }}
          onCustom={(c) => { setCustom(c); setPage(0) }}
        />
        <SortControl sort={sort} onSort={chooseSort} />
        <ClearFiltersButton
          active={search !== "" || range !== "all" || filter !== "all"}
          onClick={() => { setSearch(""); setRange("all"); setCustom({ from: "", to: "" }); setFilter("all"); setPage(0) }}
        />
        <ToolbarButton onClick={handlePrint} disabled={actionRows.length === 0}>
          Print{selectedRows.length > 0 ? ` (${selectedRows.length})` : ""}
        </ToolbarButton>
        <ToolbarButton onClick={handleExport} disabled={actionRows.length === 0}>
          Export CSV{selectedRows.length > 0 ? ` (${selectedRows.length})` : ""}
        </ToolbarButton>
      </div>

      <div className="flex gap-2 mb-4 overflow-x-auto pb-1">
        {FILTERS.map((f) => {
          const n = f.value === "all" ? inRange.length : count(f.value)
          return (
            <button
              key={f.value}
              onClick={() => { setFilter(f.value); setPage(0) }}
              className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border ${
                filter === f.value
                  ? "bg-gray-900 text-white border-gray-900"
                  : "border-gray-300 text-gray-700"
              }`}
            >
              {f.label} <span className="opacity-60">{n}</span>
            </button>
          )
        })}
      </div>

      {selectedRows.length > 0 && (
        <div className="flex items-center justify-between mb-3 px-3 py-2 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-800">
          <span>
            <b>{selectedRows.length}</b> selected &middot; {money(selectedRows.reduce((s, e) => s + e.total, 0))}
          </span>
          <button onClick={() => setSelected(new Set())} className="font-semibold underline">Clear</button>
        </div>
      )}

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
            {estimates.length === 0 ? "No estimates yet." : "No estimates match these filters."}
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
                <th className={`${TH} w-8`}>
                  <input type="checkbox" checked={allFilteredSelected} onChange={toggleAll} aria-label="Select all" />
                </th>
                <SortTH label="Date" column="date" sort={sort} onSort={chooseSort} />
                <SortTH label="No." column="number" sort={sort} onSort={chooseSort} />
                <SortTH label="Customer" column="customer" sort={sort} onSort={chooseSort} />
                <SortTH label="Amount" column="amount" sort={sort} onSort={chooseSort} right />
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
                    <td className={TD} onClick={(ev) => ev.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(e.id)} onChange={() => toggleOne(e.id)} aria-label={`Select ${e.estimate_number}`} />
                    </td>
                    <td className={`${TD} whitespace-nowrap`}>{e.estimate_date}</td>
                    <td className={`${TD} whitespace-nowrap`}>{e.estimate_number}</td>
                    <td className={`${TD} font-semibold`}>{e.customer_name}</td>
                    <td className={`${TD} text-right font-semibold whitespace-nowrap`}>{money(e.total)}</td>
                    <td className={TD}><StatusPill tone={toneFor(info.state === "declined" ? "void" : info.state, info.text)}>{info.text}</StatusPill></td>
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
                      <span className="text-[13px] font-semibold text-blue-700">
                        {e.status === "draft" ? "View / Edit" : "View"}
                      </span>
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
                  <span className="font-bold text-gray-900 text-sm">{money(e.total)}</span>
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
