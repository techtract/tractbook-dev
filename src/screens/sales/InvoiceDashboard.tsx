import AppHeader from "../../components/AppHeader"
import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import BottomNav from "../../components/BottomNav"
import { invoiceState, invoiceStatusInfo } from "../../lib/documentStatus"
import { PAGE_SIZE, Pager, ROW, StatusPill, TABLE_WRAP, TD, TH, paginate, toneFor } from "../../components/ui/TableBits"
import { DateRangeControl, ProgressStrip, SearchBox, SortControl, SortTH, StatCard, ToolbarButton } from "../../components/ui/ListBits"
import ClearFiltersButton from "../../components/ui/ClearFiltersButton"
import { type CustomDates, type DateRange, type Sort, downloadCsv, inDateRange, money, printTable, sortRows } from "../../lib/listTools"

interface InvoiceRow {
  id: string
  invoice_number: string
  status: string
  due_date: string | null
  total: number
  invoice_date: string
  customer_name: string
}

type Filter = "all" | "draft" | "sent" | "overdue" | "paid" | "void"

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "sent", label: "Not paid" },
  { value: "overdue", label: "Overdue" },
  { value: "paid", label: "Paid" },
  { value: "void", label: "Void" },
]

function matchesFilter(i: InvoiceRow, f: Filter): boolean {
  if (f === "all") return true
  if (f === "overdue") return invoiceState(i.status, i.due_date) === "overdue"
  return i.status === f
}

export default function InvoiceDashboard() {
  const navigate = useNavigate()
  const [invoices, setInvoices] = useState<InvoiceRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>("all")
  const [search, setSearch] = useState("")
  const [range, setRange] = useState<DateRange>("all")
  const [custom, setCustom] = useState<CustomDates>({ from: "", to: "" })
  const [sort, setSort] = useState<Sort>({ key: "added", dir: "desc" })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [page, setPage] = useState(0)

  useEffect(() => {
    loadInvoices()
  }, [])

  async function loadInvoices() {
    setLoading(true)
    setError(null)

    const { data: userData } = await supabase.auth.getUser()
    if (!userData.user) {
      setError("You must be signed in to view invoices.")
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
      .from("invoices")
      .select("id, invoice_number, status, due_date, total, invoice_date, customers(name)")
      .eq("business_id", membership.business_id)
      .order("created_at", { ascending: false })

    if (fetchError) {
      setError(fetchError.message)
      setLoading(false)
      return
    }

    const rows: InvoiceRow[] = (data || []).map((row: any) => ({
      id: row.id,
      invoice_number: row.invoice_number,
      status: row.status,
      due_date: row.due_date,
      total: row.total,
      invoice_date: row.invoice_date,
      customer_name: row.customers?.name || "Unknown customer",
    }))

    setInvoices(rows)
    setLoading(false)
  }

  // The cards and chip counts follow the date range; the table also follows the chip and the search.
  const inRange = useMemo(() => invoices.filter((i) => inDateRange(i.invoice_date, range, new Date(), custom)), [invoices, range, custom])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const matching = inRange.filter((i) => {
      if (!matchesFilter(i, filter)) return false
      if (!q) return true
      const info = invoiceStatusInfo(i.status, i.due_date)
      return (
        i.customer_name.toLowerCase().includes(q) ||
        i.invoice_number.toLowerCase().includes(q) ||
        info.text.toLowerCase().includes(q) ||
        i.total.toFixed(2).includes(q)
      )
    })
    return sortRows(matching, sort, {
      date: (r) => r.invoice_date,
      number: (r) => r.invoice_number,
      customer: (r) => r.customer_name,
      amount: (r) => r.total,
    })
  }, [inRange, filter, search, sort])

  function chooseSort(s: Sort) {
    setSort(s)
    setPage(0)
  }

  const totalOf = (f: Filter) => inRange.filter((i) => matchesFilter(i, f)).reduce((s, i) => s + i.total, 0)
  const countOf = (f: Filter) => inRange.filter((i) => matchesFilter(i, f)).length

  const draftTotal = totalOf("draft")
  const notPaidTotal = totalOf("sent")
  const overdueTotal = totalOf("overdue")
  const paidTotal = totalOf("paid")

  // Void invoices are not money owed or earned, so they stay out of the shares.
  const liveTotal = draftTotal + notPaidTotal + paidTotal
  const share = (n: number) => (liveTotal > 0 ? n / liveTotal : 0)
  const billed = notPaidTotal + paidTotal // everything actually sent to customers

  const overdueCount = invoices.filter((i) => invoiceState(i.status, i.due_date) === "overdue").length
  const dueSoonCount = invoices.filter((i) => {
    const info = invoiceStatusInfo(i.status, i.due_date)
    return info.state === "sent" && (info.text.startsWith("Due in") || info.text === "Due today")
  }).length

  const selectedRows = filtered.filter((i) => selected.has(i.id))
  const actionRows = selectedRows.length > 0 ? selectedRows : filtered
  const allFilteredSelected = filtered.length > 0 && filtered.every((i) => selected.has(i.id))

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setSelected(allFilteredSelected ? new Set() : new Set(filtered.map((i) => i.id)))
  }

  function chooseFilter(f: Filter) {
    setFilter((cur) => (cur === f ? "all" : f))
    setPage(0)
  }

  const HEADERS = ["Date", "No.", "Customer", "Amount", "Status", "Due"]
  const tableRows = (rows: InvoiceRow[]) =>
    rows.map((i) => [
      i.invoice_date,
      i.invoice_number,
      i.customer_name,
      i.total.toFixed(2),
      invoiceStatusInfo(i.status, i.due_date).text,
      i.due_date || "",
    ])

  function handlePrint() {
    const total = actionRows.reduce((s, i) => s + i.total, 0)
    const ok = printTable(
      "Invoices",
      `${actionRows.length} invoice${actionRows.length === 1 ? "" : "s"} · total ${money(total)} · printed ${new Date().toLocaleDateString()}`,
      HEADERS,
      tableRows(actionRows).map((r) => [r[0], r[1], r[2], `$${r[3]}`, r[4], r[5]]),
      [3]
    )
    if (!ok) setError("Your browser blocked the print window. Allow pop-ups for this site and try again.")
  }

  function handleExport() {
    downloadCsv(`invoices-${new Date().toISOString().slice(0, 10)}.csv`, HEADERS, tableRows(actionRows))
  }

  return (
    <div className="h-screen glass-screen flex flex-col max-w-sm tb-wide mx-auto overflow-hidden">
      <div className="flex-1 overflow-y-auto px-6 pt-6 pb-28">
      <AppHeader />

      {/* Phones only: from tablet width up the left menu has these links */}
      <div className="flex gap-1 mb-4 border-b border-gray-200 md:hidden">
        <button
          onClick={() => navigate("/estimates")}
          className="flex-1 text-center py-2 text-xs font-semibold text-gray-500"
        >
          Estimates
        </button>
        <button className="flex-1 text-center py-2 text-xs font-semibold text-blue-700 border-b-2 border-blue-700">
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

      {(dueSoonCount > 0 || overdueCount > 0) && (
        <div className="mb-4 p-3 bg-brand-success-soft border border-brand-success-line rounded-lg">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-bold flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-full bg-blue-600 inline-block" /> Klara suggests
            </span>
          </div>
          <p className="text-xs text-gray-700">
            {overdueCount > 0 && (
              <>
                <span className="font-semibold text-red-700">{overdueCount} invoice{overdueCount > 1 ? "s" : ""} overdue</span>
                {dueSoonCount > 0 ? ` and ${dueSoonCount} due soon` : ""} —{" "}
                <button type="button" onClick={() => navigate("/agents?tab=ar")} className="text-blue-700 font-semibold underline">follow up</button> to get paid.
              </>
            )}
            {overdueCount === 0 && (
              <>
                {dueSoonCount} invoice{dueSoonCount > 1 ? "s" : ""} due soon —{" "}
                <button type="button" onClick={() => navigate("/agents?tab=ar")} className="text-blue-700 font-semibold underline">send reminders now</button> before they're overdue.
              </>
            )}
          </p>
        </div>
      )}

      <div className="md:flex md:items-end md:justify-between md:mb-5">
        <div>
          <h2 className="text-xl font-bold mb-1 md:text-[26px]">Invoices</h2>
          <p className="text-xs text-gray-500 mb-3 md:text-[14px] md:mb-0">Invoices at a glance</p>
        </div>
        <button
          onClick={() => navigate("/invoices/new")}
          className="hidden md:inline-flex btn-glass btn-glass-success"
        >
          + Create invoice
        </button>
      </div>

      <div className="flex gap-2 overflow-x-auto mb-4 pb-1 md:grid md:grid-cols-5 md:gap-4 md:overflow-visible md:mb-6">
        <button
          onClick={() => navigate("/invoices/new")}
          className="shrink-0 w-28 border border-dashed border-gray-300 rounded-xl p-3 flex flex-col items-center justify-center gap-1 md:w-auto md:min-h-[96px] md:bg-white"
        >
          <span className="text-blue-700 text-lg font-bold">+</span>
          <span className="text-[11px] font-semibold text-gray-600 text-center md:text-[13px]">New invoice</span>
        </button>
        <StatCard label="Draft" amount={draftTotal} count={countOf("draft")} share={share(draftTotal)} color="#969696" active={filter === "draft"} onClick={() => chooseFilter("draft")} />
        <StatCard label="Not paid" amount={notPaidTotal} count={countOf("sent")} share={share(notPaidTotal)} color="#e5a000" active={filter === "sent"} onClick={() => chooseFilter("sent")} />
        <StatCard label="Overdue" amount={overdueTotal} count={countOf("overdue")} share={share(overdueTotal)} color="#bb433e" active={filter === "overdue"} onClick={() => chooseFilter("overdue")} />
        <StatCard label="Paid" amount={paidTotal} count={countOf("paid")} share={share(paidTotal)} color="#52b846" active={filter === "paid"} onClick={() => chooseFilter("paid")} />
      </div>

      {billed > 0 && (
        <ProgressStrip
          title="Collected so far"
          share={paidTotal / billed}
          color="#52b846"
          caption={`${money(paidTotal)} paid of ${money(billed)} sent to customers. ${money(notPaidTotal)} still to collect${overdueTotal > 0 ? `, ${money(overdueTotal)} of it overdue` : ""}.`}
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
        {FILTERS.map((f) => (
          <button
            key={f.value}
            onClick={() => { setFilter(f.value); setPage(0) }}
            className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border ${
              filter === f.value
                ? "bg-gray-900 text-white border-gray-900"
                : "border-gray-300 text-gray-700"
            }`}
          >
            {f.label} <span className="opacity-60">{f.value === "all" ? inRange.length : countOf(f.value)}</span>
          </button>
        ))}
      </div>

      {selectedRows.length > 0 && (
        <div className="flex items-center justify-between mb-3 px-3 py-2 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-800">
          <span>
            <b>{selectedRows.length}</b> selected &middot; {money(selectedRows.reduce((s, i) => s + i.total, 0))}
          </span>
          <button onClick={() => setSelected(new Set())} className="font-semibold underline">Clear</button>
        </div>
      )}

      <button
        onClick={() => navigate("/invoices/new")}
        className="w-full mb-5 btn-glass btn-glass-success min-h-11 md:hidden"
      >
        + Create invoice
      </button>

      {error && <p className="text-red-500 text-sm mb-4">{error}</p>}

      {loading ? (
        <p className="text-gray-500 text-sm">Loading invoices...</p>
      ) : filtered.length === 0 ? (
        <div className="text-center py-12">
          <p className="text-gray-500 text-sm mb-1">
            {invoices.length === 0 ? "No invoices yet." : "No invoices match these filters."}
          </p>
          {invoices.length === 0 && (
            <p className="text-gray-400 text-xs">Convert an accepted estimate, or create an invoice directly.</p>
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
                <th className={TH}>Due</th>
                <th className={`${TH} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody>
              {paginate(filtered, page, PAGE_SIZE).map((i) => {
                const info = invoiceStatusInfo(i.status, i.due_date)
                return (
                  <tr key={i.id} onClick={() => navigate(`/invoices/${i.id}`)} className={ROW}>
                    <td className={TD} onClick={(ev) => ev.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(i.id)} onChange={() => toggleOne(i.id)} aria-label={`Select ${i.invoice_number}`} />
                    </td>
                    <td className={`${TD} whitespace-nowrap`}>{i.invoice_date}</td>
                    <td className={`${TD} whitespace-nowrap`}>{i.invoice_number}</td>
                    <td className={`${TD} font-semibold`}>{i.customer_name}</td>
                    <td className={`${TD} text-right font-semibold whitespace-nowrap`}>{money(i.total)}</td>
                    <td className={TD}><StatusPill tone={toneFor(info.state, info.text)}>{info.text}</StatusPill></td>
                    <td className={`${TD} whitespace-nowrap text-gray-600`}>{i.due_date || "-"}</td>
                    <td className={`${TD} text-right`}>
                      <span className="text-[13px] font-semibold text-blue-700">
                        {i.status === "draft" ? "View / Edit" : "View"}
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
          {filtered.map((i) => {
            const info = invoiceStatusInfo(i.status, i.due_date)
            return (
              <div
                key={i.id}
                onClick={() => navigate(`/invoices/${i.id}`)}
                className="border border-gray-200 rounded-lg px-4 py-3 cursor-pointer active:bg-gray-50"
              >
                <div className="flex justify-between items-start mb-1">
                  <span className="font-semibold text-gray-900 text-sm">{i.customer_name}</span>
                  <span className="font-bold text-gray-900 text-sm">{money(i.total)}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-xs text-gray-400">
                    No. {i.invoice_number} &middot; {i.invoice_date}
                  </span>
                  <span className={`text-xs font-semibold ${info.className}`}>{info.text}</span>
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
