import { useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { useChart, type Account } from "../../hooks/useChart"
import { ScorePill, StatusPill, TH, TD } from "../../components/ui/TableBits"
import {
  TYPE_LABEL, TYPE_ORDER, TYPE_SINGULAR, accountsToCsv, downloadText, formatMoney, naturalBalance, type AccountType,
} from "../../lib/ledger"

const TABS: { key: "all" | AccountType; label: string }[] = [
  { key: "all", label: "All" },
  { key: "asset", label: "Assets" },
  { key: "liability", label: "Liabilities" },
  { key: "equity", label: "Equity" },
  { key: "income", label: "Income" },
  { key: "cogs", label: "COGS" },
  { key: "expense", label: "Expenses" },
]

interface Draft {
  id: string | null
  code: string
  name: string
  description: string
  account_type: AccountType
  tag: string
  is_active: boolean
  locked: boolean // type cannot change once the account has entries
}

const BLANK: Draft = { id: null, code: "", name: "", description: "", account_type: "expense", tag: "", is_active: true, locked: false }

export default function ChartOfAccounts() {
  const navigate = useNavigate()
  const acct = useAccount()
  const { accounts, loading, error, reload } = useChart(acct.businessId)
  const canEdit = ["owner", "admin"].includes(acct.role)

  const [tab, setTab] = useState<"all" | AccountType>("all")
  const [query, setQuery] = useState("")
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const balanceOf = (a: Account) => naturalBalance(a.account_type, a.debit_total, a.credit_total)

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return accounts.filter(
      (a) => (tab === "all" || a.account_type === tab) && (!q || a.name.toLowerCase().includes(q) || a.code.includes(q) || (a.tag || "").toLowerCase().includes(q))
    )
  }, [accounts, tab, query])

  const lowConfidence = accounts.filter((a) => a.ai_confidence !== null && a.ai_confidence < 0.7).length

  async function loadStandard() {
    if (!acct.businessId) return
    setBusy(true)
    setMessage(null)
    const { error: e } = await supabase.rpc("seed_default_chart", { p_business_id: acct.businessId })
    setBusy(false)
    if (e) setMessage(e.message)
    else await reload()
  }

  async function save() {
    if (!draft || !acct.businessId) return
    setBusy(true)
    setMessage(null)
    const { error: e } = await supabase.rpc("save_account", {
      p_business_id: acct.businessId,
      p_id: draft.id,
      p_code: draft.code,
      p_name: draft.name,
      p_description: draft.description,
      p_account_type: draft.account_type,
      p_tag: draft.tag,
      p_is_active: draft.is_active,
    })
    setBusy(false)
    if (e) {
      setMessage(e.message)
      return
    }
    setDraft(null)
    await reload()
  }

  function edit(a: Account) {
    setMessage(null)
    setDraft({
      id: a.id, code: a.code, name: a.name, description: a.description || "", account_type: a.account_type,
      tag: a.tag || "", is_active: a.is_active, locked: a.debit_total + a.credit_total > 0,
    })
  }

  function exportCsv() {
    downloadText(
      "chart-of-accounts.csv",
      accountsToCsv(accounts.map((a) => ({ code: a.code, name: a.name, type: a.account_type, tag: a.tag, balance: balanceOf(a), active: a.is_active })))
    )
  }

  const field = "w-full h-11 rounded-xl border border-gray-300 bg-white px-3 text-[14px]"

  return (
    <div className="tb-wide px-6 py-6 md:p-0">
      <div className="max-w-7xl">
        <button type="button" onClick={() => navigate("/accounting")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>

        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div>
            <h1 className="text-[26px]">Chart of accounts</h1>
            <p className="text-[14px] text-gray-500">The list of accounts every transaction is sorted into.</p>
          </div>
          {accounts.length > 0 && (
            <div className="flex gap-3">
              <button type="button" onClick={exportCsv} className="h-11 px-5 rounded-full border border-gray-300 bg-white text-[14px] font-semibold">Export CSV</button>
              {canEdit && (
                <button type="button" onClick={() => { setMessage(null); setDraft({ ...BLANK }) }} className="h-11 px-5 rounded-full bg-brand-blue text-white text-[14px] font-semibold">
                  Add account
                </button>
              )}
            </div>
          )}
        </div>

        {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}
        {message && !draft && <p role="alert" className="text-sm text-red-600 mb-4">{message}</p>}

        {loading || acct.loading ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : accounts.length === 0 ? (
          <div className="rounded-2xl border border-gray-200 bg-white py-16 px-6 text-center">
            <h2 className="text-xl mb-2">Start with a standard chart</h2>
            <p className="text-gray-500 text-sm max-w-md mx-auto mb-6">
              We will add 43 common accounts for a Canadian small business: bank, receivables, HST, revenue and typical expenses. You can rename, add or switch off any of them later.
            </p>
            {canEdit ? (
              <button type="button" onClick={loadStandard} disabled={busy} className="h-11 px-6 rounded-full bg-brand-blue text-white text-[14px] font-semibold disabled:opacity-50">
                {busy ? "Adding..." : "Load standard chart"}
              </button>
            ) : (
              <p className="text-xs text-gray-500">Only the business owner can set up the chart of accounts.</p>
            )}
          </div>
        ) : (
          <>
            {lowConfidence > 0 && (
              <div className="rounded-xl border border-[#f1d58a] bg-[#fff8e1] px-4 py-3 text-[13px] text-[#6b4a00] mb-4">
                Klara is not sure about {lowConfidence} account{lowConfidence === 1 ? "" : "s"}. Open them and check the name and type.
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 mb-4">
              <div className="flex flex-wrap gap-1.5">
                {TABS.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
                    className={`h-9 px-4 rounded-full text-[13px] font-semibold ${tab === t.key ? "bg-brand-blue text-white" : "bg-white border border-gray-300 text-gray-700"}`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, code or tag"
                aria-label="Search accounts"
                className="h-9 w-full md:w-72 md:ml-auto rounded-full border border-gray-300 bg-white px-4 text-[13px]"
              />
            </div>

            {visible.length === 0 && <p className="text-sm text-gray-500">No accounts match.</p>}

            {TYPE_ORDER.filter((t) => visible.some((a) => a.account_type === t)).map((t) => {
              const rows = visible.filter((a) => a.account_type === t)
              const total = rows.reduce((sum, a) => sum + balanceOf(a), 0)
              return (
                <section key={t} className="mb-6">
                  <div className="flex items-center justify-between mb-2 px-1">
                    <h2 className="text-[15px] font-semibold">{TYPE_LABEL[t]} <span className="text-gray-400 font-normal">({rows.length})</span></h2>
                    <span className="text-[13px] font-semibold text-gray-700">{formatMoney(total)}</span>
                  </div>
                  <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
                    <table className="w-full min-w-[640px] table-fixed">
                      <thead>
                        <tr>
                          <th className={`${TH} w-24`}>Code</th>
                          <th className={TH}>Account</th>
                          <th className={`${TH} hidden md:table-cell w-40`}>Tag</th>
                          <th className={`${TH} text-right w-40`}>Balance</th>
                          <th className={`${TH} hidden md:table-cell w-36`}>Klara</th>
                          <th className={`${TH} w-20`} />
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((a) => (
                          <tr key={a.id} className="border-t border-gray-200">
                            <td className={`${TD} text-gray-500`}>{a.code}</td>
                            <td className={TD}>
                              <div className={`font-medium ${a.is_active ? "" : "text-gray-400"}`}>{a.name}</div>
                              {a.description && <div className="text-[12px] text-gray-500">{a.description}</div>}
                            </td>
                            <td className={`${TD} hidden md:table-cell`}>{a.tag ? <StatusPill tone="neutral">{a.tag}</StatusPill> : ""}{!a.is_active && <StatusPill tone="warn">Inactive</StatusPill>}</td>
                            <td className={`${TD} text-right font-semibold`}>{formatMoney(balanceOf(a))}</td>
                            <td className={`${TD} hidden md:table-cell`}><ScorePill score={a.ai_confidence === null ? null : Math.round(a.ai_confidence * 100)} /></td>
                            <td className={`${TD} text-right`}>
                              {canEdit && <button type="button" onClick={() => edit(a)} className="text-brand-blue text-[13px] font-semibold">Edit</button>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )
            })}
          </>
        )}
      </div>

      {draft && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-end md:items-center justify-center p-0 md:p-6" role="dialog" aria-modal="true" aria-label={draft.id ? "Edit account" : "Add account"}>
          <div className="bg-white w-full md:max-w-lg rounded-t-2xl md:rounded-2xl p-6 max-h-[92vh] overflow-y-auto">
            <h2 className="text-[20px] mb-4">{draft.id ? "Edit account" : "Add account"}</h2>
            <div className="grid grid-cols-3 gap-3 mb-3">
              <label className="text-[12px] font-semibold text-gray-600">Code
                <input className={`${field} mt-1`} value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} inputMode="numeric" />
              </label>
              <label className="col-span-2 text-[12px] font-semibold text-gray-600">Name
                <input className={`${field} mt-1`} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
            </div>
            <label className="block text-[12px] font-semibold text-gray-600 mb-3">Type
              <select className={`${field} mt-1`} value={draft.account_type} disabled={draft.locked} onChange={(e) => setDraft({ ...draft, account_type: e.target.value as AccountType })}>
                {TYPE_ORDER.map((t) => <option key={t} value={t}>{TYPE_SINGULAR[t]}</option>)}
              </select>
              {draft.locked && <span className="font-normal text-gray-500">This account has entries, so its type is fixed.</span>}
            </label>
            <label className="block text-[12px] font-semibold text-gray-600 mb-3">Tag (optional)
              <input className={`${field} mt-1`} value={draft.tag} onChange={(e) => setDraft({ ...draft, tag: e.target.value })} />
            </label>
            <label className="block text-[12px] font-semibold text-gray-600 mb-3">Description (optional)
              <input className={`${field} mt-1`} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 text-[14px] mb-4">
              <input type="checkbox" checked={draft.is_active} onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })} />
              Active (can be used in new entries)
            </label>
            {message && <p role="alert" className="text-sm text-red-600 mb-3">{message}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setDraft(null)} className="h-11 px-5 rounded-full border border-gray-300 text-[14px] font-semibold">Cancel</button>
              <button type="button" onClick={save} disabled={busy || !draft.code.trim() || !draft.name.trim()} className="h-11 px-6 rounded-full bg-brand-blue text-white text-[14px] font-semibold disabled:opacity-50">
                {busy ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
