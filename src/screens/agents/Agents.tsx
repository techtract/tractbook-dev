import { useCallback, useEffect, useRef, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { useChart } from "../../hooks/useChart"
import { StatusPill, TH, TD, type Tone } from "../../components/ui/TableBits"
import { formatMoney, toCents } from "../../lib/ledger"
import { TIER_LABEL, tierFor, type Tier } from "../../lib/klara"
import { ArCard, ArQueue, useAr } from "./ArAgent"

interface Suggestion {
  id: string
  account_id: string | null
  confidence: number
  source: "history" | "ai"
  reason: string | null
  bank_transactions: {
    posted_date: string
    name: string | null
    merchant_name: string | null
    amount: number
    bank_account_id: string
  } | null
}

interface BankAcct {
  id: string
  name: string | null
  mask: string | null
  ledger_account_id: string | null
}

const TIER_TONE: Record<Tier, Tone> = { high: "success", medium: "warn", low: "danger" }

const COMING: { key: string; title: string; detail: string }[] = [
  { key: "ap", title: "AP agent", detail: "Tracks bills you owe, flags odd ones and asks you to approve payment." },
  { key: "voice", title: "Voice agent", detail: "Makes the follow-up calls for AR and AP, so you step in only afterwards." },
]

export default function Agents() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const acct = useAccount()
  const { accounts, reload: reloadChart } = useChart(acct.businessId)
  const canEdit = ["owner", "admin"].includes(acct.role)
  const ar = useAr(acct.businessId, canEdit)
  const [tab, setTab] = useState<"bookkeeper" | "ar">(searchParams.get("tab") === "ar" ? "ar" : "bookkeeper")

  const [enabled, setEnabled] = useState(false)
  const [banks, setBanks] = useState<BankAcct[]>([])
  const [pending, setPending] = useState<Suggestion[]>([])
  const [approvedCount, setApprovedCount] = useState(0)
  const [choice, setChoice] = useState<Record<string, string>>({})
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const triedAutoLink = useRef(false)

  const active = accounts.filter((a) => a.is_active)
  const unlinked = banks.filter((b) => !b.ledger_account_id)

  const load = useCallback(async () => {
    if (!acct.businessId) return
    const [s, b, p, c] = await Promise.all([
      supabase.from("agent_settings").select("enabled").eq("business_id", acct.businessId).eq("agent_key", "bookkeeper").maybeSingle(),
      supabase.from("bank_accounts").select("id, name, mask, ledger_account_id").eq("business_id", acct.businessId).order("name"),
      supabase
        .from("transaction_suggestions")
        .select("id, account_id, confidence, source, reason, bank_transactions(posted_date, name, merchant_name, amount, bank_account_id)")
        .eq("business_id", acct.businessId).eq("status", "pending")
        .order("created_at", { ascending: false }).limit(200),
      supabase.from("transaction_suggestions").select("id", { count: "exact", head: true }).eq("business_id", acct.businessId).eq("status", "approved"),
    ])
    if (b.error || p.error) setError("Could not load the agent.")
    else {
      setError(null)
      setEnabled(!!s.data?.enabled)
      setBanks((b.data || []) as BankAcct[])
      setPending(((p.data || []) as unknown as Suggestion[]).map((r) => ({ ...r, confidence: Number(r.confidence) })))
      setApprovedCount(c.count || 0)
    }
    setLoading(false)
  }, [acct.businessId])

  useEffect(() => {
    if (!acct.loading) load()
  }, [acct.loading, load])

  // Once the chart exists, link bank accounts to it automatically (checking, savings, cards, loans).
  useEffect(() => {
    if (loading || !canEdit || !acct.businessId || accounts.length === 0 || unlinked.length === 0 || triedAutoLink.current) return
    triedAutoLink.current = true
    supabase.rpc("auto_link_bank_accounts", { p_business_id: acct.businessId }).then(({ data, error: e }) => {
      if (!e && Number(data) > 0) {
        setNote(`Linked ${data} bank account${Number(data) === 1 ? "" : "s"} to your chart automatically.`)
        load()
      }
    })
  }, [loading, canEdit, acct.businessId, accounts.length, unlinked.length, load])

  async function rpc(name: string, args: Record<string, unknown>) {
    const { error: e } = await supabase.rpc(name, args)
    if (e) {
      setError(e.message)
      return false
    }
    setError(null)
    return true
  }

  async function toggle() {
    if (!acct.businessId) return
    setBusy(true)
    if (await rpc("set_agent_enabled", { p_business_id: acct.businessId, p_agent: "bookkeeper", p_enabled: !enabled })) setEnabled(!enabled)
    setBusy(false)
  }

  async function link(bankId: string, accountId: string) {
    setBusy(true)
    if (await rpc("link_bank_account", { p_bank_account_id: bankId, p_account_id: accountId || null })) await load()
    setBusy(false)
  }

  async function loadStandardChart() {
    if (!acct.businessId) return
    setBusy(true)
    triedAutoLink.current = false
    if (await rpc("seed_default_chart", { p_business_id: acct.businessId })) await reloadChart()
    setBusy(false)
  }

  async function run() {
    if (!acct.businessId) return
    setBusy(true)
    setNote(null)
    setError(null)
    const { data, error: e } = await supabase.functions.invoke("klara-classify", { body: { business_id: acct.businessId } })
    if (e) {
      let msg = "Klara could not run. Please try again."
      try {
        const body = await (e as { context?: Response }).context?.json()
        if (body?.error) msg = String(body.error)
      } catch {
        // keep the generic message
      }
      setError(msg)
    } else {
      setNote(data?.message || `Klara reviewed ${data?.created ?? 0} transaction${data?.created === 1 ? "" : "s"}.`)
      await load()
    }
    setBusy(false)
  }

  async function approve(s: Suggestion) {
    setBusy(true)
    const target = choice[s.id] || s.account_id || ""
    if (await rpc("approve_suggestion", { p_suggestion_id: s.id, p_account_id: target || null })) await load()
    setBusy(false)
  }

  async function skip(s: Suggestion) {
    setBusy(true)
    if (await rpc("reject_suggestion", { p_suggestion_id: s.id })) await load()
    setBusy(false)
  }

  async function approveAllHigh() {
    setBusy(true)
    for (const s of pending.filter((x) => tierFor(x.confidence) === "high" && x.account_id)) {
      const bank = banks.find((b) => b.id === s.bank_transactions?.bank_account_id)
      if (!bank?.ledger_account_id) continue
      if (!(await rpc("approve_suggestion", { p_suggestion_id: s.id, p_account_id: null }))) break
    }
    await load()
    setBusy(false)
  }

  const pickedRows = pending.filter((s) => picked.has(s.id))
  const allPicked = pending.length > 0 && pickedRows.length === pending.length

  function togglePick(id: string) {
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function approveSelected() {
    setBusy(true)
    setError(null)
    let done = 0
    const problems: string[] = []
    for (const s of pickedRows) {
      const label = s.bank_transactions?.merchant_name || s.bank_transactions?.name || "Transaction"
      const bank = banks.find((b) => b.id === s.bank_transactions?.bank_account_id)
      const target = choice[s.id] || s.account_id || null
      if (!bank?.ledger_account_id || !target) {
        problems.push(`${label}: choose an account first`)
        continue
      }
      const { error: e } = await supabase.rpc("approve_suggestion", { p_suggestion_id: s.id, p_account_id: target })
      if (e) {
        problems.push(`${label} ${s.bank_transactions?.posted_date || ""}: ${e.message}`)
        continue
      }
      done++
    }
    setPicked(new Set())
    await load()
    setNote(`Approved ${done} of ${pickedRows.length}.`)
    if (problems.length > 0) {
      const shown = problems.slice(0, 5).join(" | ")
      setError(`${problems.length} could not be approved and were left in the list. ${shown}${problems.length > 5 ? " ..." : ""}`)
    }
    setBusy(false)
  }

  async function skipSelected() {
    setBusy(true)
    setError(null)
    let done = 0
    for (const s of pickedRows) {
      const { error: e } = await supabase.rpc("reject_suggestion", { p_suggestion_id: s.id })
      if (e) {
        setError(e.message)
        break
      }
      done++
    }
    setPicked(new Set())
    await load()
    setNote(`Skipped ${done} of ${pickedRows.length}.`)
    setBusy(false)
  }

  const highCount = pending.filter((s) => tierFor(s.confidence) === "high" && s.account_id).length
  const select = "h-9 rounded-lg border border-gray-300 bg-white px-2 text-[13px] w-full max-w-[280px]"

  return (
    <div className="tb-wide px-6 py-6 md:p-0">
      <div className="max-w-7xl">
        <button type="button" onClick={() => navigate("/dashboard")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <h1 className="text-[26px] mb-1">Agents</h1>
        <p className="text-[14px] text-gray-500 mb-6">Agents do the routine work. They only suggest, and nothing reaches your books until you approve it.</p>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mb-8">
          <div onClick={() => setTab("bookkeeper")} className={`cursor-pointer rounded-2xl bg-white p-5 flex flex-col gap-3 min-h-[150px] ${tab === "bookkeeper" ? "border-2 border-brand-blue" : "border border-gray-200"}`}>
            <div className="flex items-center justify-between">
              <span className="text-[16px] font-semibold">Bookkeeper (Klara)</span>
              <StatusPill tone={enabled ? "success" : "neutral"}>{enabled ? "On" : "Off"}</StatusPill>
            </div>
            <p className="text-[13px] text-gray-500">Sorts every bank transaction into the right account and prepares the journal entry.</p>
            <div className="mt-auto flex items-center justify-between text-[13px]">
              <span className="text-gray-600">{pending.length} waiting · {approvedCount} approved</span>
              {canEdit && (
                <button type="button" onClick={(e) => { e.stopPropagation(); toggle() }} disabled={busy || loading} className="font-semibold text-brand-blue disabled:opacity-50">
                  {enabled ? "Turn off" : "Turn on"}
                </button>
              )}
            </div>
          </div>
          <ArCard ar={ar} canEdit={canEdit} selected={tab === "ar"} onSelect={() => setTab("ar")} />
          {COMING.map((c) => (
            <div key={c.key} className="rounded-2xl border border-gray-200 bg-white p-5 flex flex-col gap-3 min-h-[150px] opacity-80">
              <div className="flex items-center justify-between">
                <span className="text-[16px] font-semibold">{c.title}</span>
                <StatusPill tone="neutral">Soon</StatusPill>
              </div>
              <p className="text-[13px] text-gray-500">{c.detail}</p>
            </div>
          ))}
        </div>

        {tab === "bookkeeper" && (
          <>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-[20px]">Bookkeeper: waiting for you</h2>
            <p className="text-[13px] text-gray-500">High means you have approved this merchant for this account before. Medium and Low are Klara's best guess.</p>
          </div>
          <div className="flex gap-3">
            {highCount > 0 && canEdit && (
              <button type="button" onClick={approveAllHigh} disabled={busy} className="h-11 px-5 rounded-full border border-brand-blue text-brand-blue text-[14px] font-semibold disabled:opacity-40">
                Approve all High ({highCount})
              </button>
            )}
            {canEdit && (
              <button type="button" onClick={run} disabled={busy || !enabled || accounts.length === 0} className="h-11 px-5 rounded-full bg-brand-blue text-white text-[14px] font-semibold disabled:opacity-40">
                {busy ? "Working..." : "Review new transactions"}
              </button>
            )}
          </div>
        </div>

        {error && <p role="alert" className="text-sm text-red-600 mb-3">{error}</p>}
        {note && <p className="text-sm text-brand-success-dark mb-3">{note}</p>}
        {!canEdit && !acct.loading && <p className="text-xs text-gray-500 mb-3">Only the business owner can run Klara.</p>}
        {canEdit && !enabled && !loading && <p className="text-[13px] text-gray-500 mb-3">Klara is off. Turn her on to start.</p>}

        {accounts.length === 0 && !loading && canEdit && (
          <div className="rounded-xl border border-[#f1d58a] bg-[#fff8e1] px-4 py-3 text-[13px] text-[#6b4a00] mb-4 flex flex-wrap items-center justify-between gap-3">
            <span>Klara needs a chart of accounts to sort into.</span>
            <button type="button" onClick={loadStandardChart} disabled={busy} className="font-semibold underline disabled:opacity-50">Load standard chart</button>
          </div>
        )}

        {unlinked.length > 0 && accounts.length > 0 && canEdit && (
          <div className="rounded-xl border border-[#f1d58a] bg-[#fff8e1] px-4 py-4 text-[13px] text-[#6b4a00] mb-4">
            <p className="font-semibold mb-2">Choose an account for these bank accounts</p>
            <p className="mb-3">Checking, savings, cards and loans link by themselves. These ones need you to pick, because a journal entry needs both sides.</p>
            <div className="flex flex-col gap-2">
              {unlinked.map((b) => (
                <div key={b.id} className="flex flex-wrap items-center gap-3">
                  <span className="w-56 truncate">{b.name || "Account"}{b.mask ? ` ending ${b.mask}` : ""}</span>
                  <select aria-label={`Chart account for ${b.name || "bank account"}`} className={select} value="" disabled={busy} onChange={(e) => link(b.id, e.target.value)}>
                    <option value="">Choose an account</option>
                    {active.filter((a) => a.account_type === "asset" || a.account_type === "liability").map((a) => (
                      <option key={a.id} value={a.id}>{a.code} {a.name}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {loading || acct.loading ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : pending.length === 0 ? (
          <div className="rounded-2xl border border-gray-200 bg-white py-14 px-6 text-center">
            <h3 className="text-lg mb-1">Nothing waiting</h3>
            <p className="text-gray-500 text-sm max-w-md mx-auto">
              {enabled ? "Press Review new transactions and Klara will suggest an account for each one." : "Turn Klara on, then press Review new transactions."}
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
            {canEdit && pickedRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-[#E8EEFC] text-[13px]">
                <span className="font-semibold">{pickedRows.length} selected</span>
                <button type="button" onClick={approveSelected} disabled={busy} className="h-9 px-4 rounded-full bg-brand-blue text-white font-semibold disabled:opacity-50">Approve selected</button>
                <button type="button" onClick={skipSelected} disabled={busy} className="h-9 px-4 rounded-full border border-gray-300 bg-white font-semibold disabled:opacity-50">Skip selected</button>
                <button type="button" onClick={() => setPicked(new Set())} disabled={busy} className="h-9 px-3 font-semibold text-gray-600">Clear</button>
              </div>
            )}
            <table className="w-full min-w-[860px]">
              <thead>
                <tr>
                  {canEdit && (
                    <th className={`${TH} w-10`}>
                      <input type="checkbox" aria-label="Select all suggestions" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(pending.map((x) => x.id)))} className="h-4 w-4" />
                    </th>
                  )}
                  <th className={`${TH} w-28`}>Date</th>
                  <th className={TH}>Transaction</th>
                  <th className={`${TH} text-right w-32`}>Amount</th>
                  <th className={`${TH} w-80`}>Account</th>
                  <th className={`${TH} w-28`}>Klara</th>
                  <th className={`${TH} w-44`} />
                </tr>
              </thead>
              <tbody>
                {pending.map((s) => {
                  const t = s.bank_transactions
                  if (!t) return null
                  const tier = tierFor(s.confidence)
                  const bank = banks.find((b) => b.id === t.bank_account_id)
                  const ready = !!bank?.ledger_account_id
                  return (
                    <tr key={s.id} className={`border-t border-gray-200 align-top ${picked.has(s.id) ? "bg-[#F3F6FE]" : ""}`}>
                      {canEdit && (
                        <td className={TD}>
                          <input type="checkbox" aria-label={`Select ${t.merchant_name || t.name || "transaction"}`} checked={picked.has(s.id)} onChange={() => togglePick(s.id)} className="h-4 w-4" />
                        </td>
                      )}
                      <td className={TD}>{t.posted_date}</td>
                      <td className={TD}>
                        <div className="font-medium">{t.merchant_name || t.name || "Transaction"}</div>
                        <div className="text-[12px] text-gray-500">{s.reason}</div>
                      </td>
                      <td className={`${TD} text-right font-semibold ${Number(t.amount) > 0 ? "text-brand-success-dark" : ""}`}>
                        {formatMoney(toCents(t.amount))}
                      </td>
                      <td className={TD}>
                        <select
                          aria-label="Account"
                          className={select}
                          value={choice[s.id] ?? s.account_id ?? ""}
                          onChange={(e) => setChoice((c) => ({ ...c, [s.id]: e.target.value }))}
                        >
                          <option value="">Choose an account</option>
                          {active.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                        </select>
                      </td>
                      <td className={TD}><StatusPill tone={TIER_TONE[tier]}>{TIER_LABEL[tier]}</StatusPill></td>
                      <td className={`${TD} text-right whitespace-nowrap`}>
                        {canEdit && (
                          <>
                            <button type="button" onClick={() => approve(s)} disabled={busy || !ready || !(choice[s.id] ?? s.account_id)} title={ready ? "" : "Link this bank account first"} className="h-9 px-4 rounded-full bg-brand-blue text-white text-[13px] font-semibold disabled:opacity-40">
                              Approve
                            </button>
                            <button type="button" onClick={() => skip(s)} disabled={busy} className="h-9 px-3 text-[13px] font-semibold text-gray-600 disabled:opacity-50">Skip</button>
                          </>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {approvedCount > 0 && (
          <p className="mt-4 text-[13px] text-gray-600">
            Approved suggestions become draft journal entries.{" "}
            <button type="button" onClick={() => navigate("/accounting/journal-entries")} className="text-brand-blue font-semibold">Review drafts</button>
          </p>
        )}
          </>
        )}
        {tab === "ar" && <ArQueue ar={ar} canEdit={canEdit} />}
      </div>
    </div>
  )
}
