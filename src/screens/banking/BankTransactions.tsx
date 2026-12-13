import { useCallback, useEffect, useMemo, useState } from "react"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { useNavigate } from "react-router-dom"
import { useToast } from "../../components/ui/Toast"
import TxnFilterBar from "../../components/ui/TxnFilterBar"
import { NO_FILTER, filterTxns, sortTxns, type TxnFilter, type TxnSort, type TxnSortKey } from "../../lib/txnFilters"

interface BankAccount {
  id: string
  name: string | null
  mask: string | null
}

interface BankTransaction {
  id: string
  bank_account_id: string
  posted_date: string
  name: string | null
  merchant_name: string | null
  amount: number
  currency: string
  pending: boolean
  match_status: "unmatched" | "suggested" | "matched" | "ignored"
  import_batch_id: string | null
}

interface ImportBatch {
  id: string
  file_name: string | null
  sheet_name: string | null
}

const PAGE_SIZE = 1000

// Every transaction of the business, a page at a time, so filters never miss older rows.
async function loadAll(businessId: string) {
  const all: BankTransaction[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("bank_transactions")
      .select("id, bank_account_id, posted_date, name, merchant_name, amount, currency, pending, match_status, import_batch_id")
      .eq("business_id", businessId)
      .order("posted_date", { ascending: false })
      .order("id")
      .range(from, from + PAGE_SIZE - 1)
    if (error) return { data: all, error }
    all.push(...((data || []) as BankTransaction[]))
    if ((data || []).length < PAGE_SIZE) return { data: all, error: null }
  }
}

type StatusFilter = "all" | "unmatched" | "suggested" | "matched"

const STATUS_LABEL: Record<string, string> = {
  unmatched: "Unmatched",
  suggested: "Suggested match",
  matched: "Matched",
  ignored: "Ignored",
}

const STATUS_STYLE: Record<string, string> = {
  unmatched: "bg-[#ECEEF1] text-[#475569]",
  suggested: "bg-[#E8EEFC] text-[#0D44DA]",
  matched: "bg-[#E6F4EA] text-[#1B6B2F]",
  ignored: "bg-[#ECEEF1] text-[#475569]",
}

const CAN_SYNC_ROLES = ["owner", "admin"]

function money(value: number, currency: string) {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(Math.abs(Number(value)))
}

function dateLabel(iso: string) {
  return new Date(iso + "T00:00:00").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" })
}

export default function BankTransactions() {
  const navigate = useNavigate()
  const toast = useToast()
  const acct = useAccount()
  const businessId = acct.businessId

  const [accounts, setAccounts] = useState<BankAccount[]>([])
  const [rows, setRows] = useState<BankTransaction[]>([])
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [status, setStatus] = useState<StatusFilter>("all")
  const [accountId, setAccountId] = useState("all")
  const [imports, setImports] = useState<ImportBatch[]>([])
  const [source, setSource] = useState("all")
  const [filter, setFilter] = useState<TxnFilter>(NO_FILTER)
  const [sort, setSort] = useState<TxnSort>({ key: "date", dir: "desc" })
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    if (!businessId) return
    const [accRes, txRes, impRes] = await Promise.all([
      supabase.from("bank_accounts").select("id, name, mask").eq("business_id", businessId).order("name"),
      loadAll(businessId),
      supabase.from("bank_import_batches").select("id, file_name, sheet_name").eq("business_id", businessId).order("created_at", { ascending: false }),
    ])
    if (accRes.error || txRes.error) {
      setError("Could not load your transactions.")
    } else {
      setAccounts((accRes.data || []) as BankAccount[])
      setRows(txRes.data)
      setImports((impRes.data || []) as ImportBatch[])
    }
    setLoading(false)
  }, [businessId])

  useEffect(() => {
    if (acct.loading) return
    load()
  }, [acct.loading, load])

  async function syncNow() {
    if (!businessId) return
    setSyncing(true)
    setError(null)
    setMessage(null)
    const { data, error: fnError } = await supabase.functions.invoke("plaid-sync", { body: { business_id: businessId } })
    if (fnError) {
      setError("The sync did not finish. Please try again.")
    } else if (data?.reason) {
      setError(String(data.reason))
    } else if (data?.not_ready) {
      setMessage("Your bank is still preparing your transactions. Try again in a minute.")
    } else {
      setMessage(`Synced: ${data?.added ?? 0} new, ${data?.modified ?? 0} updated.`)
      await load()
    }
    setSyncing(false)
  }

  const accountName = useMemo(() => {
    const m = new Map<string, string>()
    accounts.forEach((a) => m.set(a.id, `${a.name || "Account"}${a.mask ? ` ····${a.mask}` : ""}`))
    return m
  }, [accounts])

  const counts = useMemo(() => {
    const c = { unmatched: 0, suggested: 0, matched: 0 }
    rows.forEach((r) => {
      if (r.match_status in c) c[r.match_status as keyof typeof c]++
    })
    return c
  }, [rows])

  const visible = useMemo(() => {
    const list = rows
      .filter((r) => {
        if (status !== "all" && r.match_status !== status) return false
        if (accountId !== "all" && r.bank_account_id !== accountId) return false
        if (source === "feed") return !r.import_batch_id
        return source === "all" || r.import_batch_id === source
      })
      .map((row) => ({ row, posted_date: row.posted_date, amount: Number(row.amount), name: [row.merchant_name, row.name].filter(Boolean).join(" ") }))
    return sortTxns(filterTxns(list, filter), sort).map((t) => t.row)
  }, [rows, status, accountId, source, filter, sort])

  const otherFilterOn = status !== "all" || accountId !== "all" || source !== "all"

  function clearOthers() {
    setStatus("all")
    setAccountId("all")
    setSource("all")
    setConfirming(false)
  }

  // A heading that sorts its column. Clicking it again reverses the order.
  const sortHead = (key: TxnSortKey, label: string, right = false) => {
    const active = sort.key === key
    return (
      <th className={`px-4 py-3 whitespace-nowrap ${right ? "text-right" : ""}`} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
        <button type="button" onClick={() => setSort({ key, dir: active && sort.dir === "asc" ? "desc" : "asc" })} className="font-semibold">
          {label} <span aria-hidden="true" className={active ? "text-brand-blue" : "text-gray-400"}>{active ? (sort.dir === "asc" ? "\u25B2" : "\u25BC") : "\u2195"}</span>
        </button>
      </th>
    )
  }

  const canSync = CAN_SYNC_ROLES.includes(acct.role)

  // Only rows you can see are ever acted on, even if you picked others before changing a filter.
  const pickedVisible = useMemo(() => visible.filter((r) => picked.has(r.id)), [visible, picked])
  const allPicked = visible.length > 0 && pickedVisible.length === visible.length

  function toggleOne(id: string) {
    setConfirming(false)
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setConfirming(false)
    setPicked(allPicked ? new Set() : new Set(visible.map((r) => r.id)))
  }

  async function deleteSelected() {
    if (!businessId || pickedVisible.length === 0) return
    setDeleting(true)
    setError(null)
    setMessage(null)
    const { data, error: rpcError } = await supabase.rpc("delete_bank_transactions", {
      p_business_id: businessId,
      p_ids: pickedVisible.map((r) => r.id),
    })
    if (rpcError) {
      setError(rpcError.message)
      toast({ tone: "error", title: "Could not delete the transactions", body: rpcError.message })
    } else {
      const deleted = Number(data?.deleted ?? 0)
      const kept = Number(data?.kept ?? 0)
      toast({
        tone: kept > 0 ? "warning" : "success",
        title: `${deleted} transaction${deleted === 1 ? "" : "s"} deleted`,
        body:
          kept > 0
            ? `${kept} ${kept === 1 ? "was" : "were"} kept because ${kept === 1 ? "it is" : "they are"} posted to your books or matched to an invoice. Void the journal entry first if you want to remove ${kept === 1 ? "it" : "them"}.`
            : "You can import the statement again, or disconnect the bank now.",
        action: kept > 0 ? { label: "Go to Journal entries", to: "/accounting/journal-entries" } : undefined,
      })
      setPicked(new Set())
      await load()
    }
    setConfirming(false)
    setDeleting(false)
  }

  const chips: { key: StatusFilter; label: string }[] = [
    { key: "all", label: `All ${rows.length}` },
    { key: "unmatched", label: `Unmatched ${counts.unmatched}` },
    { key: "suggested", label: `Suggested ${counts.suggested}` },
    { key: "matched", label: `Matched ${counts.matched}` },
  ]

  return (
    <div className="px-6 py-6 md:p-0">
      <div className="max-w-7xl">
        <button type="button" onClick={() => navigate("/accounting")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-[26px]">Transactions</h1>
          <p className="text-[14px] text-gray-500">Money in and out of your connected accounts.</p>
        </div>
        {canSync && (
          <button
            type="button"
            onClick={syncNow}
            disabled={syncing || acct.loading}
            className="h-10 px-4 rounded-full bg-[#0D44DA] text-white text-sm font-semibold disabled:opacity-50"
          >
            {syncing ? "Syncing..." : "Sync now"}
          </button>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error}</p>}
      {message && <p className="text-sm text-gray-600 mb-3">{message}</p>}

      <div className="flex flex-wrap items-center gap-2 mb-4">
        {chips.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setStatus(c.key)}
            className={`h-10 px-4 rounded-full text-sm font-semibold border ${
              status === c.key ? "bg-[#0D44DA] text-white border-[#0D44DA]" : "bg-white text-black border-[#D1D5DB]"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="mb-3">
        <TxnFilterBar value={filter} onChange={(f) => { setFilter(f); setConfirming(false) }} extraActive={otherFilterOn} onClear={clearOthers}>
          <select value={accountId} onChange={(e) => { setAccountId(e.target.value); setConfirming(false) }} aria-label="Account" className="h-10 max-w-[220px] rounded-lg border border-gray-300 bg-white px-3 text-[13px] text-gray-800">
            <option value="all">All accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{accountName.get(a.id)}</option>
            ))}
          </select>
          {imports.length > 0 && (
            <select value={source} onChange={(e) => { setSource(e.target.value); setConfirming(false) }} aria-label="Source" className="h-10 max-w-[220px] rounded-lg border border-gray-300 bg-white px-3 text-[13px] text-gray-800">
              <option value="all">All sources</option>
              <option value="feed">Bank connection</option>
              {imports.map((b) => (
                <option key={b.id} value={b.id}>{[b.file_name || "Imported file", b.sheet_name].filter(Boolean).join(", ")}</option>
              ))}
            </select>
          )}
        </TxnFilterBar>
      </div>
      {!loading && rows.length > 0 && (
        <p className="mb-3 text-[13px] text-gray-500">Showing {visible.length} of {rows.length} transactions</p>
      )}

      {canSync && pickedVisible.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 mb-3 rounded-xl bg-[#E8EEFC] px-4 py-2.5 text-sm">
          <span className="font-semibold">{pickedVisible.length} selected</span>
          {confirming ? (
            <>
              <span className="text-gray-700">Delete {pickedVisible.length} transaction{pickedVisible.length === 1 ? "" : "s"}? This cannot be undone.</span>
              <button type="button" onClick={deleteSelected} disabled={deleting} className="h-9 px-4 rounded-full bg-[#BB433E] text-white font-semibold disabled:opacity-50">
                {deleting ? "Deleting..." : "Yes, delete"}
              </button>
              <button type="button" onClick={() => setConfirming(false)} disabled={deleting} className="h-9 px-3 font-semibold text-gray-600">Cancel</button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => setConfirming(true)} className="h-9 px-4 rounded-full bg-white border border-[#BB433E] text-[#BB433E] font-semibold">Delete selected</button>
              <button type="button" onClick={() => setPicked(new Set())} className="h-9 px-3 font-semibold text-gray-600">Clear</button>
            </>
          )}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-gray-500">Loading...</p>
      ) : visible.length === 0 ? (
        <div className="text-center text-sm text-gray-500 py-16">
          {rows.length === 0
            ? "No transactions yet. Tap Sync now once your bank is connected."
            : "No transactions match these filters."}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#e2e2e2] overflow-x-auto">
          <table className="w-full text-sm min-w-[720px]">
            <thead>
              <tr className="bg-[#f7f7f7] text-left text-xs font-semibold text-[#545454]">
                {canSync && (
                  <th className="pl-4 py-3 w-8">
                    <input type="checkbox" aria-label="Select all transactions" checked={allPicked} onChange={toggleAll} className="h-4 w-4 accent-[#0D44DA]" />
                  </th>
                )}
                {sortHead("date", "Date")}
                {sortHead("description", "Description")}
                <th className="px-4 py-3">Account</th>
                {sortHead("in", "Money in", true)}
                {sortHead("out", "Money out", true)}
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} className={`border-t border-[#e2e2e2] ${picked.has(r.id) ? "bg-[#F3F6FE]" : ""}`}>
                  {canSync && (
                    <td className="pl-4 py-3 w-8">
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.merchant_name || r.name || "transaction"}`}
                        checked={picked.has(r.id)}
                        onChange={() => toggleOne(r.id)}
                        className="h-4 w-4 accent-[#0D44DA]"
                      />
                    </td>
                  )}
                  <td className="px-4 py-3 whitespace-nowrap">{dateLabel(r.posted_date)}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{r.merchant_name || r.name || "Transaction"}</div>
                    {r.pending && <div className="text-xs text-[#8A4B08]">Pending</div>}
                  </td>
                  <td className="px-4 py-3 text-[#545454]">{accountName.get(r.bank_account_id) || "-"}</td>
                  <td className="px-4 py-3 text-right font-semibold text-[#1B6B2F]">
                    {r.amount > 0 ? money(r.amount, r.currency) : ""}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold">
                    {r.amount < 0 ? money(r.amount, r.currency) : ""}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-block text-xs font-semibold rounded-full px-2.5 py-1 ${STATUS_STYLE[r.match_status]}`}>
                      {STATUS_LABEL[r.match_status]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </div>
    </div>
  )
}
