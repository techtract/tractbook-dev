import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { Pager, StatusPill, TH, TD, paginate, PAGE_SIZE, type Tone } from "../../components/ui/TableBits"
import { formatMoney, toCents } from "../../lib/ledger"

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

const ACTION_LABEL: Record<string, string> = {
  "journal_entry.created": "Created",
  "journal_entry.adjusted": "Adjusting entry created",
  "journal_entry.posted": "Posted",
  "journal_entry.void": "Voided",
  "journal_entry.deleted": "Deleted",
  "journal_entry.reclassified": "Reclassified",
}

const STATUS_TONE: Record<Entry["status"], Tone> = { draft: "neutral", posted: "success", void: "danger" }
const FILTERS: { key: "all" | Entry["status"]; label: string }[] = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "posted", label: "Posted" },
  { key: "void", label: "Void" },
]

export default function JournalEntries() {
  const navigate = useNavigate()
  const acct = useAccount()
  const canEdit = ["owner", "admin"].includes(acct.role)

  const [entries, setEntries] = useState<Entry[]>([])
  const [lines, setLines] = useState<Line[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<"all" | Entry["status"]>("all")
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [voiding, setVoiding] = useState<string | null>(null)
  const [reason, setReason] = useState("")
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [accounts, setAccounts] = useState<{ id: string; label: string }[]>([])
  const [reclass, setReclass] = useState<string | null>(null)
  const [fromAcc, setFromAcc] = useState("")
  const [toAcc, setToAcc] = useState("")
  const [reclassReason, setReclassReason] = useState("")
  const [history, setHistory] = useState<HistoryRow[]>([])

  const load = useCallback(async () => {
    if (!acct.businessId) return
    const [e, l, a] = await Promise.all([
      supabase.from("journal_entries").select("id, entry_number, entry_date, memo, source, status, void_reason, reclassified_from").eq("business_id", acct.businessId).order("entry_date", { ascending: false }).order("entry_number", { ascending: false }),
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

  // Change history for the entry that is open. Only owners and admins can read the audit log.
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

  const totals = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of lines) m.set(l.entry_id, (m.get(l.entry_id) || 0) + toCents(l.debit))
    return m
  }, [lines])

  const shown = entries.filter((e) => filter === "all" || e.status === filter)
  const pageRows = paginate(shown, page, PAGE_SIZE)

  // Bulk actions only ever touch draft entries that are in the current filtered list.
  const draftShown = shown.filter((e) => e.status === "draft")
  const pickedDrafts = draftShown.filter((e) => picked.has(e.id))
  const allDraftsPicked = draftShown.length > 0 && pickedDrafts.length === draftShown.length

  function togglePick(id: string) {
    setConfirmDelete(false)
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function bulk(fn: "post_journal_entry" | "delete_draft_journal_entry", verb: string) {
    setBusy(true)
    setError(null)
    setNotice(null)
    let done = 0
    let failed = false
    for (const e of pickedDrafts) {
      const { error: rpcError } = await supabase.rpc(fn, { p_entry_id: e.id })
      if (rpcError) {
        setError(`${e.entry_number}: ${rpcError.message}`)
        failed = true
        break
      }
      done++
    }
    setPicked(new Set())
    setConfirmDelete(false)
    await load()
    setBusy(false)
    if (done > 0) setNotice(`${verb} ${done} entr${done === 1 ? "y" : "ies"}.${failed ? " Stopped at the first problem." : ""}`)
  }

  async function act(fn: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true)
    setError(null)
    const { error: e } = await fn()
    setBusy(false)
    if (e) setError(e.message)
    else {
      setVoiding(null)
      setReason("")
      setReclass(null)
      setReclassReason("")
      await load()
    }
  }

  function startReclass(entryId: string) {
    const own = lines.filter((l) => l.entry_id === entryId)
    setVoiding(null)
    setReclass(entryId)
    setFromAcc(own[0]?.account_id || "")
    setToAcc("")
    setReclassReason("")
  }

  return (
    <div className="tb-wide px-6 py-6 md:p-0">
      <div className="max-w-7xl">
        <button type="button" onClick={() => navigate("/accounting")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div>
            <h1 className="text-[26px]">Journal entries</h1>
            <p className="text-[14px] text-gray-500">Each money event written as debits and credits. Posted entries never change.</p>
          </div>
          {canEdit && (
            <button type="button" onClick={() => navigate("/accounting/journal-entries/new")} className="h-11 px-5 rounded-full bg-brand-blue text-white text-[14px] font-semibold">
              New entry
            </button>
          )}
        </div>

        {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}
        {notice && <p className="text-sm text-gray-600 mb-4">{notice}</p>}

        <div className="flex gap-1.5 mb-4">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" onClick={() => { setFilter(f.key); setPage(0) }}
              className={`h-9 px-4 rounded-full text-[13px] font-semibold ${filter === f.key ? "bg-brand-blue text-white" : "bg-white border border-gray-300 text-gray-700"}`}>
              {f.label}
            </button>
          ))}
        </div>

        {loading || acct.loading ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : shown.length === 0 ? (
          <div className="rounded-2xl border border-gray-200 bg-white py-16 px-6 text-center">
            <h2 className="text-xl mb-2">No journal entries yet</h2>
            <p className="text-gray-500 text-sm max-w-md mx-auto">Use a journal entry for things that are not an invoice or a bank transaction, such as an owner contribution or a correction.</p>
          </div>
        ) : (
          <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
            {canEdit && pickedDrafts.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-[#E8EEFC] text-[13px]">
                <span className="font-semibold">{pickedDrafts.length} draft{pickedDrafts.length === 1 ? "" : "s"} selected</span>
                {confirmDelete ? (
                  <>
                    <span className="text-gray-700">Delete these drafts? This cannot be undone.</span>
                    <button type="button" disabled={busy} onClick={() => bulk("delete_draft_journal_entry", "Deleted")} className="h-9 px-4 rounded-full bg-[#bb433e] text-white font-semibold disabled:opacity-50">Yes, delete</button>
                    <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)} className="h-9 px-3 font-semibold text-gray-600">Cancel</button>
                  </>
                ) : (
                  <>
                    <button type="button" disabled={busy} onClick={() => bulk("post_journal_entry", "Posted")} className="h-9 px-4 rounded-full bg-brand-blue text-white font-semibold disabled:opacity-50">{busy ? "Working..." : "Post selected"}</button>
                    <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)} className="h-9 px-4 rounded-full border border-[#bb433e] text-[#bb433e] bg-white font-semibold disabled:opacity-50">Delete selected</button>
                    <button type="button" disabled={busy} onClick={() => setPicked(new Set())} className="h-9 px-3 font-semibold text-gray-600">Clear</button>
                  </>
                )}
              </div>
            )}
            <table className="w-full min-w-[640px]">
              <thead>
                <tr>
                  {canEdit && (
                    <th className={`${TH} w-10`}>
                      {draftShown.length > 0 && (
                        <input type="checkbox" aria-label="Select all draft entries" checked={allDraftsPicked} onChange={() => { setConfirmDelete(false); setPicked(allDraftsPicked ? new Set() : new Set(draftShown.map((x) => x.id))) }} className="h-4 w-4" />
                      )}
                    </th>
                  )}
                  <th className={TH}>Entry</th>
                  <th className={TH}>Date</th>
                  <th className={TH}>Memo</th>
                  <th className={`${TH} text-right`}>Amount</th>
                  <th className={TH}>Status</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((e) => {
                  const open = openId === e.id
                  const own = lines.filter((l) => l.entry_id === e.id)
                  return (
                    <Fragment key={e.id}>
                      <tr className={`border-t border-gray-200 cursor-pointer hover:bg-blue-50/60 ${picked.has(e.id) ? "bg-[#F3F6FE]" : ""}`} onClick={() => setOpenId(open ? null : e.id)}>
                        {canEdit && (
                          <td className={TD} onClick={(ev) => ev.stopPropagation()}>
                            {e.status === "draft" && (
                              <input type="checkbox" aria-label={`Select ${e.entry_number}`} checked={picked.has(e.id)} onChange={() => togglePick(e.id)} className="h-4 w-4" />
                            )}
                          </td>
                        )}
                        <td className={`${TD} font-semibold`}>
                          {e.entry_number}
                          {e.source === "adjustment" && <span className="ml-2 text-[11px] font-semibold text-gray-500">Adjusting</span>}
                        </td>
                        <td className={TD}>{e.entry_date}</td>
                        <td className={`${TD} text-gray-600`}>{e.memo || "-"}</td>
                        <td className={`${TD} text-right font-semibold`}>{formatMoney(totals.get(e.id) || 0)}</td>
                        <td className={TD}><StatusPill tone={STATUS_TONE[e.status]}>{e.status[0].toUpperCase() + e.status.slice(1)}</StatusPill></td>
                      </tr>
                      {open && (
                        <tr className="bg-gray-50">
                          <td colSpan={6} className="px-4 py-4">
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
                            {canEdit && e.status === "draft" && (
                              <div className="flex gap-3">
                                <button type="button" disabled={busy} onClick={() => act(() => supabase.rpc("post_journal_entry", { p_entry_id: e.id }))} className="h-10 px-5 rounded-full bg-brand-blue text-white text-[13px] font-semibold disabled:opacity-50">Post entry</button>
                                <button type="button" disabled={busy} onClick={() => act(() => supabase.rpc("delete_draft_journal_entry", { p_entry_id: e.id }))} className="h-10 px-5 rounded-full border border-gray-300 text-[13px] font-semibold disabled:opacity-50">Delete draft</button>
                              </div>
                            )}
                            {e.reclassified_from && (
                              <p className="text-[13px] text-gray-600 mb-2">Adjusts {entries.find((x) => x.id === e.reclassified_from)?.entry_number || "an earlier entry"}.</p>
                            )}
                            {canEdit && e.status === "posted" && reclass === e.id && (
                              <div className="flex flex-wrap items-center gap-3 mb-3">
                                <select value={fromAcc} onChange={(x) => setFromAcc(x.target.value)} aria-label="Account to move out of" className="h-10 rounded-xl border border-gray-300 px-3 text-[13px] bg-white">
                                  {[...new Set(own.map((l) => l.account_id))].map((id) => (
                                    <option key={id} value={id}>{names[id] || "Account"}</option>
                                  ))}
                                </select>
                                <span className="text-[13px] text-gray-500">to</span>
                                <select value={toAcc} onChange={(x) => setToAcc(x.target.value)} aria-label="Account to move into" className="h-10 rounded-xl border border-gray-300 px-3 text-[13px] bg-white">
                                  <option value="">Choose account</option>
                                  {accounts.filter((a) => a.id !== fromAcc).map((a) => (
                                    <option key={a.id} value={a.id}>{a.label}</option>
                                  ))}
                                </select>
                                <input value={reclassReason} onChange={(x) => setReclassReason(x.target.value)} placeholder="Why is it being moved?" aria-label="Reason for reclassifying" className="h-10 w-64 rounded-xl border border-gray-300 px-3 text-[13px]" />
                                <button type="button" disabled={busy || !toAcc || !reclassReason.trim()} onClick={() => act(() => supabase.rpc("reclassify_entry", { p_entry_id: e.id, p_from_account: fromAcc, p_to_account: toAcc, p_reason: reclassReason }))} className="h-10 px-5 rounded-full bg-brand-blue text-white text-[13px] font-semibold disabled:opacity-50">Reclassify</button>
                                <button type="button" onClick={() => setReclass(null)} className="text-[13px] font-semibold text-gray-600">Cancel</button>
                              </div>
                            )}
                            {canEdit && e.status === "posted" && reclass !== e.id && voiding !== e.id && (
                              <button type="button" onClick={() => startReclass(e.id)} className="h-10 px-5 mr-3 rounded-full border border-gray-300 text-[13px] font-semibold">Reclassify…</button>
                            )}
                            {canEdit && e.status === "posted" && (
                              voiding === e.id ? (
                                <div className="flex flex-wrap items-center gap-3">
                                  <input value={reason} onChange={(x) => setReason(x.target.value)} placeholder="Why is it being voided?" aria-label="Reason for voiding" className="h-10 w-72 rounded-xl border border-gray-300 px-3 text-[13px]" />
                                  <button type="button" disabled={busy || !reason.trim()} onClick={() => act(() => supabase.rpc("void_journal_entry", { p_entry_id: e.id, p_reason: reason }))} className="h-10 px-5 rounded-full bg-[#bb433e] text-white text-[13px] font-semibold disabled:opacity-50">Void entry</button>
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
        <Pager page={page} pageSize={PAGE_SIZE} total={shown.length} onPage={setPage} />
      </div>
    </div>
  )
}
