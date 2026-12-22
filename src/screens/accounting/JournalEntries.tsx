import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { Pager, StatusPill, TH, TD, paginate, type Tone } from "../../components/ui/TableBits"
import { downloadText, formatMoney, toCents } from "../../lib/ledger"
import { useToast } from "../../components/ui/Toast"
import ConfirmDialog from "../../components/ui/ConfirmDialog"

interface Line {
  id: string
  entry_id: string
  account_id: string
  debit: number
  credit: number
  description: string | null
  sort_order: number
}

interface Entry {
  id: string
  entry_number: string
  entry_date: string
  memo: string | null
  source: string
  status: "draft" | "posted" | "void"
  void_reason: string | null
  reclassified_from: string | null
}

interface HistoryRow {
  id: string
  action: string
  created_at: string
  details: Record<string, unknown>
}

type SortKey = "entry" | "date" | "amount" | "status"

const ACTION_LABEL: Record<string, string> = {
  "journal_entry.created": "Created",
  "journal_entry.adjusted": "Adjusting entry created",
  "journal_entry.posted": "Posted",
  "journal_entry.void": "Voided",
  "journal_entry.deleted": "Deleted",
  "journal_entry.reclassified": "Reclassified",
}

const SOURCE_LABEL: Record<string, string> = {
  manual: "Manual",
  bank: "Bank",
  invoice: "Invoice",
  expense: "Expense",
  system: "System",
  adjustment: "Adjusting",
}

const STATUS_TONE: Record<Entry["status"], Tone> = { draft: "neutral", posted: "success", void: "danger" }
const STATUS_ORDER: Record<Entry["status"], number> = { draft: 0, posted: 1, void: 2 }
const FILTERS: { key: "all" | Entry["status"]; label: string }[] = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "posted", label: "Posted" },
  { key: "void", label: "Void" },
]
const PAGE_SIZES = [25, 50, 100]

const field = "h-10 rounded-xl border border-gray-300 px-3 text-[13px] bg-white"

export default function JournalEntries() {
  const navigate = useNavigate()
  const acct = useAccount()
  const canEdit = ["owner", "admin", "accountant"].includes(acct.role)

  const [entries, setEntries] = useState<Entry[]>([])
  const [lines, setLines] = useState<Line[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [accounts, setAccounts] = useState<{ id: string; label: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const toast = useToast()
  const isOwner = acct.role === "owner"
  const [dialog, setDialog] = useState<null | "post" | "delete" | "void" | "purge">(null)
  const [purgeText, setPurgeText] = useState("")
  const [busy, setBusy] = useState(false)

  // Filters, sorting and paging
  const [filter, setFilter] = useState<"all" | Entry["status"]>("all")
  const [search, setSearch] = useState("")
  const [source, setSource] = useState("all")
  const [accountFilter, setAccountFilter] = useState("all")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [sortKey, setSortKey] = useState<SortKey>("date")
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc")
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(25)

  // One entry open at a time
  const [openId, setOpenId] = useState<string | null>(null)
  const [voiding, setVoiding] = useState<string | null>(null)
  const [reason, setReason] = useState("")
  const [reclass, setReclass] = useState<string | null>(null)
  const [fromAcc, setFromAcc] = useState("")
  const [toAcc, setToAcc] = useState("")
  const [reclassReason, setReclassReason] = useState("")
  const [history, setHistory] = useState<HistoryRow[]>([])

  // Bulk selection
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulkReason, setBulkReason] = useState("")

  const load = useCallback(async () => {
    if (!acct.businessId) return
    const [e, l, a] = await Promise.all([
      supabase.from("journal_entries").select("id, entry_number, entry_date, memo, source, status, void_reason, reclassified_from, source_id").eq("business_id", acct.businessId).order("entry_date", { ascending: false }).order("entry_number", { ascending: false }),
      supabase.from("journal_lines").select("id, entry_id, account_id, debit, credit, description, sort_order").eq("business_id", acct.businessId).order("sort_order"),
      supabase.from("chart_of_accounts").select("id, code, name, is_active").eq("business_id", acct.businessId).order("code"),
    ])
    if (e.error || l.error || a.error) setError("Could not load journal entries.")
    else {
      setError(null)
      setEntries((e.data || []) as Entry[])
      setLines((l.data || []).map((r) => ({ ...(r as Line), debit: Number(r.debit), credit: Number(r.credit) })))
      setNames(Object.fromEntries((a.data || []).map((r) => [r.id as string, `${r.code} ${r.name}`])))
      setAccounts((a.data || []).filter((r) => r.is_active).map((r) => ({ id: r.id as string, label: `${r.code} ${r.name}` })))
    }
    setLoading(false)
  }, [acct.businessId])

  useEffect(() => {
    if (!acct.loading) load()
  }, [acct.loading, load])

  // Change history for the entry that is open. Owners, admins and accountants can read the audit log.
  useEffect(() => {
    setHistory([])
    if (!openId || !canEdit) return
    let cancelled = false
    supabase
      .from("audit_logs")
      .select("id, action, created_at, details")
      .eq("record_id", openId)
      .order("created_at", { ascending: false })
      .then(({ data }) => {
        if (!cancelled) setHistory((data || []) as HistoryRow[])
      })
    return () => { cancelled = true }
  }, [openId, canEdit, entries])

  // Statement order: same-day bank entries follow their bank statement, newest first.
  const [stmtOrder, setStmtOrder] = useState<Map<string, number>>(new Map())
  useEffect(() => {
    const biz = acct.businessId
    if (!biz) return
    const byRow = new Map<string, string>()
    for (const e of entries as (Entry & { source_id?: string | null })[]) {
      if (e.source === "bank" && e.source_id) byRow.set(e.source_id, e.id)
    }
    if (byRow.size === 0) { setStmtOrder(new Map()); return }
    let cancelled = false
    ;(async () => {
      type Row = { id: string; source_row: number; posted_date: string; import_batch_id: string | null }
      const rows: Row[] = []
      for (let start = 0; ; start += 1000) {
        const { data, error } = await supabase.from("bank_transactions").select("id, source_row, posted_date, import_batch_id").eq("business_id", biz).not("source_row", "is", null).order("id").range(start, start + 999)
        if (error) return
        rows.push(...((data || []) as Row[]))
        if ((data || []).length < 1000) break
      }
      // A statement can list oldest first or newest first, so read its direction from its own dates.
      const batches = new Map<string, Row[]>()
      for (const r of rows) {
        const k = r.import_batch_id || "feed"
        const list = batches.get(k)
        if (list) list.push(r)
        else batches.set(k, [r])
      }
      const out = new Map<string, number>()
      for (const list of batches.values()) {
        list.sort((a, b) => a.source_row - b.source_row)
        const oldestFirst = list[0].posted_date <= list[list.length - 1].posted_date
        for (const r of list) {
          const entryId = byRow.get(r.id)
          if (entryId) out.set(entryId, oldestFirst ? r.source_row : -r.source_row)
        }
      }
      if (!cancelled) setStmtOrder(out)
    })()
    return () => { cancelled = true }
  }, [entries, acct.businessId])

  useEffect(() => { setPage(0) }, [filter, search, source, accountFilter, from, to, sortKey, sortDir, pageSize])

  const linesByEntry = useMemo(() => {
    const m = new Map<string, Line[]>()
    for (const l of lines) {
      const list = m.get(l.entry_id)
      if (list) list.push(l)
      else m.set(l.entry_id, [l])
    }
    return m
  }, [lines])

  const totals = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of lines) m.set(l.entry_id, (m.get(l.entry_id) || 0) + toCents(l.debit))
    return m
  }, [lines])

  const counts = useMemo(() => {
    const c = { all: entries.length, draft: 0, posted: 0, void: 0 }
    for (const e of entries) c[e.status]++
    return c
  }, [entries])

  const sources = useMemo(() => [...new Set(entries.map((e) => e.source))].sort(), [entries])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = entries.filter((e) => {
      if (filter !== "all" && e.status !== filter) return false
      if (source !== "all" && e.source !== source) return false
      if (from && e.entry_date < from) return false
      if (to && e.entry_date > to) return false
      const own = linesByEntry.get(e.id) || []
      if (accountFilter !== "all" && !own.some((l) => l.account_id === accountFilter)) return false
      if (q) {
        const hay = [
          e.entry_number,
          e.memo || "",
          SOURCE_LABEL[e.source] || e.source,
          (totals.get(e.id) || 0) / 100 + "",
          ...own.map((l) => `${names[l.account_id] || ""} ${l.description || ""}`),
        ].join(" ").toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    const dir = sortDir === "asc" ? 1 : -1
    const byNumber = (a: Entry, b: Entry) => a.entry_number.localeCompare(b.entry_number, undefined, { numeric: true })
    rows.sort((a, b) => {
      let r = 0
      if (sortKey === "date") r = a.entry_date.localeCompare(b.entry_date)
      else if (sortKey === "entry") r = byNumber(a, b)
      else if (sortKey === "amount") r = (totals.get(a.id) || 0) - (totals.get(b.id) || 0)
      else r = STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
      if (r === 0 && sortKey === "date") {
        const ka = stmtOrder.get(a.id)
        const kb = stmtOrder.get(b.id)
        if (ka !== undefined && kb !== undefined) r = ka - kb
      }
      if (r === 0) r = byNumber(a, b)
      return r * dir
    })
    return rows
  }, [entries, filter, source, from, to, accountFilter, search, sortKey, sortDir, linesByEntry, totals, names, stmtOrder])

  const pageRows = paginate(shown, page, pageSize)
  const filtersActive = filter !== "all" || source !== "all" || accountFilter !== "all" || !!from || !!to || !!search.trim()

  // Bulk actions only ever touch entries that are visible under the current filters.
  const selected = shown.filter((e) => picked.has(e.id))
  const selDrafts = selected.filter((e) => e.status === "draft")
  const selPosted = selected.filter((e) => e.status === "posted")
  const selVoid = selected.filter((e) => e.status === "void")
  const allPicked = shown.length > 0 && selected.length === shown.length

  function clearFilters() {
    setFilter("all")
    setSource("all")
    setAccountFilter("all")
    setFrom("")
    setTo("")
    setSearch("")
  }

  function sortBy(key: SortKey) {
    if (sortKey === key) setSortDir(sortDir === "asc" ? "desc" : "asc")
    else {
      setSortKey(key)
      setSortDir(key === "entry" || key === "status" ? "asc" : "desc")
    }
  }

  function togglePick(id: string) {
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function clearPicked() {
    setPicked(new Set())
    setBulkReason("")
  }

  async function bulk(fn: "post_journal_entry" | "delete_draft_journal_entry" | "void_journal_entry", items: Entry[], verb: string) {
    setBusy(true)
    setError(null)
    let done = 0
    let problem: string | null = null
    for (const e of items) {
      const args = fn === "void_journal_entry" ? { p_entry_id: e.id, p_reason: bulkReason.trim() } : { p_entry_id: e.id }
      const { error: rpcError } = await supabase.rpc(fn, args)
      if (rpcError) {
        problem = `${e.entry_number}: ${rpcError.message}`
        break
      }
      done++
    }
    setDialog(null)
    clearPicked()
    await load()
    setBusy(false)
    const many = (n: number) => `${n} entr${n === 1 ? "y" : "ies"}`
    const next =
      fn === "post_journal_entry"
        ? "They now count in your reports and the general ledger."
        : fn === "void_journal_entry"
          ? "They stay in your books as history and no longer count in reports. You can export or delete them from the Void list."
          : "They are gone for good."
    if (problem) {
      toast({
        tone: done > 0 ? "warning" : "error",
        title: done > 0 ? `${verb} ${done} of ${items.length}, then stopped` : `Nothing was ${verb.toLowerCase()}`,
        body: `${problem}. Fix that one, then try the rest again.`,
      })
    } else {
      toast({ tone: "success", title: `${many(done)} ${verb.toLowerCase()}`, body: next })
    }
  }

  // Owner only. A CSV copy downloads first, then the voided entries are removed for good.
  async function purgeVoided() {
    if (!acct.businessId || selVoid.length === 0) return
    setBusy(true)
    exportCsv(selVoid, "voided-before-delete")
    const { data, error: rpcError } = await supabase.rpc("delete_voided_entries", { p_business_id: acct.businessId, p_entry_ids: selVoid.map((e) => e.id) })
    setDialog(null)
    setPurgeText("")
    if (rpcError) {
      setBusy(false)
      toast({ tone: "error", title: "Could not delete the voided entries", body: rpcError.message })
      return
    }
    clearPicked()
    await load()
    setBusy(false)
    const n = Number((data as { deleted?: number } | null)?.deleted ?? 0)
    toast({
      tone: "success",
      title: `${n} voided entr${n === 1 ? "y" : "ies"} deleted`,
      body: "A CSV copy was saved to your downloads, and the deletion is in the audit log. Entry numbers will have gaps, and that is expected.",
    })
  }

  async function act(fn: () => PromiseLike<{ error: { message: string } | null }>, done?: { title: string; body?: string }) {
    setBusy(true)
    setError(null)
    const { error: e } = await fn()
    setBusy(false)
    if (e) {
      setError(e.message)
      toast({ tone: "error", title: "That did not go through", body: e.message })
    } else {
      if (done) toast({ tone: "success", ...done })
      setVoiding(null)
      setReason("")
      setReclass(null)
      setReclassReason("")
      await load()
    }
  }

  function startReclass(entryId: string) {
    const own = linesByEntry.get(entryId) || []
    setVoiding(null)
    setReclass(entryId)
    setFromAcc(own[0]?.account_id || "")
    setToAcc("")
    setReclassReason("")
  }

  // One row per journal line, so an accountant can filter and pivot it in Excel.
  function exportCsv(rows: Entry[], label: string) {
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const money = (n: number) => (toCents(n) / 100).toFixed(2)
    const out: string[][] = [["Entry", "Date", "Status", "Source", "Memo", "Account", "Note", "Debit", "Credit"]]
    for (const e of rows) {
      for (const l of linesByEntry.get(e.id) || []) {
        out.push([e.entry_number, e.entry_date, e.status, SOURCE_LABEL[e.source] || e.source, e.memo || "", names[l.account_id] || "", l.description || "", l.debit > 0 ? money(l.debit) : "", l.credit > 0 ? money(l.credit) : ""])
      }
    }
    downloadText(`journal-entries-${label}-${new Date().toISOString().slice(0, 10)}.csv`, out.map((r) => r.map(esc).join(",")).join("\n"))
  }

  function sortTh(k: SortKey, label: string, right?: boolean) {
    const active = sortKey === k
    return (
      <th key={k} className={`${TH} ${right ? "text-right" : ""}`} aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" onClick={() => sortBy(k)} className={`inline-flex items-center gap-1 uppercase tracking-wide ${active ? "text-gray-900" : ""}`}>
          {label}
          <span aria-hidden="true" className={active ? "" : "text-gray-300"}>{active ? (sortDir === "asc" ? "▲" : "▼") : "↕"}</span>
        </button>
      </th>
    )
  }

  const colSpan = canEdit ? 7 : 6

  return (
    <div className="tb-wide px-6 py-6 md:p-0">
      <div className="max-w-7xl">
        <button type="button" onClick={() => navigate("/accounting")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div>
            <h1 className="text-[26px]">Journal entries</h1>
            <p className="text-[14px] text-gray-500">Each money event written as debits and credits. Posted entries never change; to fix one, reclassify or void it.</p>
          </div>
          <div className="flex gap-3">
            <button type="button" disabled={shown.length === 0} onClick={() => exportCsv(shown, filtersActive ? "filtered" : "all")} className="h-11 px-5 rounded-full border border-gray-300 bg-white text-[14px] font-semibold disabled:opacity-40">
              Export CSV
            </button>
            {canEdit && (
              <button type="button" onClick={() => navigate("/accounting/journal-entries/new")} className="h-11 px-5 rounded-full bg-brand-blue text-white text-[14px] font-semibold">
                New entry
              </button>
            )}
          </div>
        </div>

        {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}

        <div className="flex flex-wrap gap-1.5 mb-3">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" onClick={() => setFilter(f.key)}
              className={`h-9 px-4 rounded-full text-[13px] font-semibold ${filter === f.key ? "bg-brand-blue text-white" : "bg-white border border-gray-300 text-gray-700"}`}>
              {f.label} <span className={filter === f.key ? "text-white/80" : "text-gray-400"}>{counts[f.key]}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-4">
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number, memo, account or amount" aria-label="Search journal entries" className={`${field} w-72`} />
          <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Filter by source" className={field}>
            <option value="all">All sources</option>
            {sources.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s] || s}</option>)}
          </select>
          <select value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)} aria-label="Filter by account" className={`${field} max-w-[220px]`}>
            <option value="all">All accounts</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" className={field} />
          <span className="text-gray-400 text-[13px]">to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" className={field} />
          {filtersActive && (
            <button type="button" onClick={clearFilters} className="h-10 px-3 text-[13px] font-semibold text-brand-blue">Clear filters</button>
          )}
        </div>

        {loading || acct.loading ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : shown.length === 0 ? (
          <div className="rounded-2xl border border-gray-200 bg-white py-16 px-6 text-center">
            <h2 className="text-xl mb-2">{filtersActive ? "No entries match these filters" : "No journal entries yet"}</h2>
            <p className="text-gray-500 text-sm max-w-md mx-auto">
              {filtersActive ? "Try a wider date range or clear the filters." : "Use a journal entry for things that are not an invoice or a bank transaction, such as an owner contribution or a correction."}
            </p>
            {filtersActive && <button type="button" onClick={clearFilters} className="mt-4 h-10 px-5 rounded-full border border-gray-300 text-[13px] font-semibold">Clear filters</button>}
          </div>
        ) : (
          <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
            {selected.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-[#E8EEFC] text-[13px]">
                <span className="font-semibold">
                  {selected.length} selected
                  <span className="font-normal text-gray-600"> ({[selDrafts.length && `${selDrafts.length} draft`, selPosted.length && `${selPosted.length} posted`].filter(Boolean).join(", ") || "void only"})</span>
                </span>
                {canEdit && selDrafts.length > 0 && (
                  <>
                    <button type="button" disabled={busy} onClick={() => setDialog("post")} className="h-9 px-4 rounded-full bg-brand-blue text-white font-semibold disabled:opacity-50">{`Post ${selDrafts.length} draft${selDrafts.length === 1 ? "" : "s"}`}</button>
                    <button type="button" disabled={busy} onClick={() => setDialog("delete")} className="h-9 px-4 rounded-full border border-[#bb433e] text-[#bb433e] bg-white font-semibold disabled:opacity-50">Delete drafts</button>
                  </>
                )}
                {canEdit && selPosted.length > 0 && (
                  <button type="button" disabled={busy} onClick={() => { setBulkReason(""); setDialog("void") }} className="h-9 px-4 rounded-full border border-[#bb433e] text-[#bb433e] bg-white font-semibold disabled:opacity-50">Void posted…</button>
                )}
                {isOwner && selVoid.length > 0 && (
                  <button type="button" disabled={busy} onClick={() => { setPurgeText(""); setDialog("purge") }} className="h-9 px-4 rounded-full border border-[#bb433e] text-[#bb433e] bg-white font-semibold disabled:opacity-50">{`Delete ${selVoid.length} voided…`}</button>
                )}
                <button type="button" disabled={busy} onClick={() => exportCsv(selected, "selected")} className="h-9 px-4 rounded-full border border-gray-300 bg-white font-semibold disabled:opacity-50">Export selected</button>
                <button type="button" disabled={busy} onClick={clearPicked} className="h-9 px-3 font-semibold text-gray-600">Clear</button>
                {selPosted.length > 0 && (
                  <span className="text-gray-500 text-[12px]">Posted entries can't be deleted. Void them first and they stay on record.</span>
                )}
              </div>
            )}
            <table className="w-full min-w-[720px]">
              <thead>
                <tr>
                  {canEdit && (
                    <th className={`${TH} w-10`}>
                      <input type="checkbox" aria-label="Select all entries in this list" checked={allPicked} onChange={() => { setPicked(allPicked ? new Set() : new Set(shown.map((x) => x.id))) }} className="h-4 w-4" />
                    </th>
                  )}
                  {sortTh("entry", "Entry")}
                  {sortTh("date", "Date")}
                  <th className={TH}>Memo</th>
                  <th className={TH}>Source</th>
                  {sortTh("amount", "Amount", true)}
                  {sortTh("status", "Status")}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((e) => {
                  const open = openId === e.id
                  const own = linesByEntry.get(e.id) || []
                  return (
                    <Fragment key={e.id}>
                      <tr className={`border-t border-gray-200 cursor-pointer hover:bg-blue-50/60 ${picked.has(e.id) ? "bg-[#F3F6FE]" : ""}`} onClick={() => setOpenId(open ? null : e.id)}>
                        {canEdit && (
                          <td className={TD} onClick={(ev) => ev.stopPropagation()}>
                            <input type="checkbox" aria-label={`Select ${e.entry_number}`} checked={picked.has(e.id)} onChange={() => togglePick(e.id)} className="h-4 w-4" />
                          </td>
                        )}
                        <td className={`${TD} font-semibold`}>{e.entry_number}</td>
                        <td className={TD}>{e.entry_date}</td>
                        <td className={`${TD} text-gray-600`}>{e.memo || "-"}</td>
                        <td className={`${TD} text-gray-600`}>{SOURCE_LABEL[e.source] || e.source}</td>
                        <td className={`${TD} text-right font-semibold`}>{formatMoney(totals.get(e.id) || 0)}</td>
                        <td className={TD}><StatusPill tone={STATUS_TONE[e.status]}>{e.status[0].toUpperCase() + e.status.slice(1)}</StatusPill></td>
                      </tr>
                      {open && (
                        <tr className="bg-gray-50">
                          <td colSpan={colSpan} className="px-4 py-4">
                            <table className="w-full text-[13px] mb-3">
                              <thead>
                                <tr className="text-left text-gray-500"><th className="py-1">Account</th><th className="py-1">Note</th><th className="py-1 text-right">Debit</th><th className="py-1 text-right">Credit</th></tr>
                              </thead>
                              <tbody>
                                {own.map((l) => (
                                  <tr key={l.id} className="border-t border-gray-200">
                                    <td className="py-1.5">{names[l.account_id] || "Account"}</td>
                                    <td className="py-1.5 text-gray-500">{l.description || ""}</td>
                                    <td className="py-1.5 text-right">{l.debit > 0 ? formatMoney(toCents(l.debit)) : ""}</td>
                                    <td className="py-1.5 text-right">{l.credit > 0 ? formatMoney(toCents(l.credit)) : ""}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            {e.status === "void" && e.void_reason && <p className="text-[13px] text-red-700 mb-2">Voided: {e.void_reason}</p>}
                            {e.reclassified_from && (
                              <p className="text-[13px] text-gray-600 mb-2">Adjusts {entries.find((x) => x.id === e.reclassified_from)?.entry_number || "an earlier entry"}.</p>
                            )}
                            {canEdit && e.status === "draft" && (
                              <div className="flex gap-3">
                                <button type="button" disabled={busy} onClick={() => act(() => supabase.rpc("post_journal_entry", { p_entry_id: e.id }), { title: `${e.entry_number} posted`, body: "It now counts in your reports and the general ledger." })} className="h-10 px-5 rounded-full bg-brand-blue text-white text-[13px] font-semibold disabled:opacity-50">Post entry</button>
                                <button type="button" disabled={busy} onClick={() => act(() => supabase.rpc("delete_draft_journal_entry", { p_entry_id: e.id }), { title: `${e.entry_number} deleted` })} className="h-10 px-5 rounded-full border border-gray-300 text-[13px] font-semibold disabled:opacity-50">Delete draft</button>
                              </div>
                            )}
                            {canEdit && e.status === "posted" && reclass === e.id && (
                              <div className="flex flex-wrap items-center gap-3 mb-3">
                                <select value={fromAcc} onChange={(x) => setFromAcc(x.target.value)} aria-label="Account to move out of" className={field}>
                                  {[...new Set(own.map((l) => l.account_id))].map((id) => (
                                    <option key={id} value={id}>{names[id] || "Account"}</option>
                                  ))}
                                </select>
                                <span className="text-[13px] text-gray-500">to</span>
                                <select value={toAcc} onChange={(x) => setToAcc(x.target.value)} aria-label="Account to move into" className={field}>
                                  <option value="">Choose account</option>
                                  {accounts.filter((a) => a.id !== fromAcc).map((a) => (
                                    <option key={a.id} value={a.id}>{a.label}</option>
                                  ))}
                                </select>
                                <input value={reclassReason} onChange={(x) => setReclassReason(x.target.value)} placeholder="Why is it being moved?" aria-label="Reason for reclassifying" className={`${field} w-64`} />
                                <button type="button" disabled={busy || !toAcc || !reclassReason.trim()} onClick={() => act(() => supabase.rpc("reclassify_entry", { p_entry_id: e.id, p_from_account: fromAcc, p_to_account: toAcc, p_reason: reclassReason }), { title: `${e.entry_number} reclassified`, body: "An adjusting entry (AJE) was posted. The original stays untouched, and both appear in the history." })} className="h-10 px-5 rounded-full bg-brand-blue text-white text-[13px] font-semibold disabled:opacity-50">Reclassify</button>
                                <button type="button" onClick={() => setReclass(null)} className="text-[13px] font-semibold text-gray-600">Cancel</button>
                              </div>
                            )}
                            {canEdit && e.status === "posted" && reclass !== e.id && voiding !== e.id && (
                              <button type="button" onClick={() => startReclass(e.id)} className="h-10 px-5 mr-3 rounded-full border border-gray-300 text-[13px] font-semibold">Reclassify…</button>
                            )}
                            {canEdit && e.status === "posted" && (
                              voiding === e.id ? (
                                <div className="flex flex-wrap items-center gap-3">
                                  <input value={reason} onChange={(x) => setReason(x.target.value)} placeholder="Why is it being voided?" aria-label="Reason for voiding" className={`${field} w-72`} />
                                  <button type="button" disabled={busy || !reason.trim()} onClick={() => act(() => supabase.rpc("void_journal_entry", { p_entry_id: e.id, p_reason: reason }), { title: `${e.entry_number} voided`, body: "It stays in your books as history. If it has an adjusting entry, void that one too." })} className="h-10 px-5 rounded-full bg-[#bb433e] text-white text-[13px] font-semibold disabled:opacity-50">Void entry</button>
                                  <button type="button" onClick={() => setVoiding(null)} className="text-[13px] font-semibold text-gray-600">Cancel</button>
                                </div>
                              ) : (
                                <button type="button" onClick={() => { setVoiding(e.id); setReason(""); setReclass(null) }} className="h-10 px-5 rounded-full border border-gray-300 text-[13px] font-semibold">Void…</button>
                              )
                            )}
                            {canEdit && history.length > 0 && (
                              <div className="mt-4 border-t border-gray-200 pt-3">
                                <p className="text-[12px] font-semibold text-gray-500 uppercase mb-1.5">History</p>
                                <ul className="text-[13px] text-gray-700 space-y-1">
                                  {history.map((h) => (
                                    <li key={h.id}>
                                      {new Date(h.created_at).toLocaleString()} · {ACTION_LABEL[h.action] || h.action}
                                      {typeof h.details.reason === "string" && h.details.reason ? `: ${h.details.reason}` : ""}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 mt-1">
          <p className="text-[13px] text-gray-500">{shown.length} of {entries.length} entr{entries.length === 1 ? "y" : "ies"}</p>
          <label className="hidden md:flex items-center gap-2 text-[13px] text-gray-500">
            Rows per page
            <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="h-8 rounded-lg border border-gray-300 px-2 bg-white">
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
        <Pager page={page} pageSize={pageSize} total={shown.length} onPage={setPage} />
        <ConfirmDialog
          open={dialog === "post"}
          title={`Post ${selDrafts.length} draft${selDrafts.length === 1 ? "" : "s"}?`}
          confirmLabel={`Post ${selDrafts.length}`}
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={() => bulk("post_journal_entry", selDrafts, "Posted")}
        >
          Posted entries cannot be edited. To change one later, use Reclassify, which adds an adjusting entry.
        </ConfirmDialog>
        <ConfirmDialog
          open={dialog === "delete"}
          title={`Delete ${selDrafts.length} draft${selDrafts.length === 1 ? "" : "s"}?`}
          confirmLabel="Delete"
          tone="danger"
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={() => bulk("delete_draft_journal_entry", selDrafts, "Deleted")}
        >
          Drafts have not touched your books yet. This cannot be undone.
        </ConfirmDialog>
        <ConfirmDialog
          open={dialog === "void"}
          title={`Void ${selPosted.length} posted entr${selPosted.length === 1 ? "y" : "ies"}?`}
          confirmLabel={`Void ${selPosted.length}`}
          tone="danger"
          busy={busy}
          reason={{ label: "Reason (required)", value: bulkReason, onChange: setBulkReason, placeholder: "For example: re-importing statements" }}
          onCancel={() => setDialog(null)}
          onConfirm={() => bulk("void_journal_entry", selPosted, "Voided")}
        >
          Voided entries stay in your books as history, but stop counting in reports. A void cannot be reversed.
        </ConfirmDialog>
        <ConfirmDialog
          open={dialog === "purge"}
          title={`Permanently delete ${selVoid.length} voided entr${selVoid.length === 1 ? "y" : "ies"}?`}
          confirmLabel="Export and delete"
          tone="danger"
          busy={busy}
          requireText={{ word: "DELETE", value: purgeText, onChange: setPurgeText }}
          onCancel={() => setDialog(null)}
          onConfirm={purgeVoided}
        >
          A CSV copy downloads first. The deletion is recorded in the audit log. Entry numbers will have gaps, and that is expected. Only the business owner can do this.
        </ConfirmDialog>
      </div>
    </div>
  )
}
