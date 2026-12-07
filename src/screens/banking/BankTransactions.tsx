import { useCallback, useEffect, useMemo, useState } from "react"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { useNavigate } from "react-router-dom"
import { useToast } from "../../components/ui/Toast"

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
  const [search, setSearch] = useState("")
  const [newestFirst, setNewestFirst] = useState(true)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    if (!businessId) return
    const [accRes, txRes] = await Promise.all([
      supabase.from("bank_accounts").select("id, name, mask").eq("business_id", businessId).order("name"),
      supabase
        .from("bank_transactions")
        .select("id, bank_account_id, posted_date, name, merchant_name, amount, currency, pending, match_status")
        .eq("business_id", businessId)
        .order("posted_date", { ascending: false })
        .limit(1000),
    ])
    if (accRes.error || txRes.error) {
      setError("Could not load your transactions.")
    } else {
      setAccounts((accRes.data || []) as BankAccount[])
      setRows((txRes.data || []) as BankTransaction[])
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
    const q = search.trim().toLowerCase()
    const list = rows.filter((r) => {
      if (status !== "all" && r.match_status !== status) return false
      if (accountId !== "all" && r.bank_account_id !== accountId) return false
      if (q && !`${r.name || ""} ${r.merchant_name || ""}`.toLowerCase().includes(q)) return false
      return true
    })
    list.sort((a, b) =>
      newestFirst ? b.posted_date.localeCompare(a.posted_date) : a.posted_date.localeCompare(b.posted_date)
    )
    return list
  }, [rows, status, accountId, search, newestFirst])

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
        <select
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          aria-label="Account"
          className="h-10 px-3 rounded-full border border-[#D1D5DB] text-sm bg-white"
        >
          <option value="all">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{accountName.get(a.id)}</option>
          ))}
        </select>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search description"
          aria-label="Search transactions"
          className="h-10 px-4 rounded-full border border-[#D1D5DB] text-sm flex-1 min-w-[160px]"
        />
        <button
          type="button"
          onClick={() => setNewestFirst((v) => !v)}
          className="h-10 px-4 rounded-full border border-[#D1D5DB] text-sm font-semibold bg-white"
        >
          Date {newestFirst ? "↓" : "↑"}
        </button>
      </div>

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
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3">Account</th>
                <th className="px-4 py-3 text-right">Money in</th>
                <th className="px-4 py-3 text-right">Money out</th>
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
