import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { useChart } from "../../hooks/useChart"
import { emptyLine, entryProblem, entryTotals, formatMoney, usableLines, type DraftLine } from "../../lib/ledger"

const today = () => new Date().toISOString().slice(0, 10)

export default function JournalEntryForm() {
  const navigate = useNavigate()
  const acct = useAccount()
  const { accounts, loading } = useChart(acct.businessId)
  const active = accounts.filter((a) => a.is_active)

  const [date, setDate] = useState(today())
  const [memo, setMemo] = useState("")
  const [lines, setLines] = useState<DraftLine[]>([emptyLine(), emptyLine()])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const totals = entryTotals(lines)
  const problem = entryProblem(lines, date)

  function setLine(i: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)))
  }

  async function submit(post: boolean) {
    if (!acct.businessId || problem) return
    if (post && !totals.balanced) return
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc("create_journal_entry", {
      p_business_id: acct.businessId,
      p_entry_date: date,
      p_memo: memo,
      p_lines: usableLines(lines).map((l) => ({
        account_id: l.accountId,
        debit: Number(l.debit) || 0,
        credit: Number(l.credit) || 0,
        description: l.description,
      })),
      p_post: post,
    })
    setBusy(false)
    if (e) setError(e.message)
    else navigate("/accounting/journal-entries")
  }

  const input = "h-11 rounded-xl border border-gray-300 bg-white px-3 text-[14px] w-full"

  if (!acct.loading && !["owner", "admin", "accountant"].includes(acct.role)) {
    return <div className="px-6 py-6 md:p-0"><p className="text-sm text-gray-500">Only the business owner, an admin or an accountant can write journal entries.</p></div>
  }

  return (
    <div className="tb-wide px-6 py-6 md:p-0">
      <div className="max-w-5xl">
        <button type="button" onClick={() => navigate("/accounting/journal-entries")} aria-label="Back" className="w-10 h-10 -ml-2 mb-2 flex items-center justify-center md:hidden">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <h1 className="text-[26px] mb-1">New journal entry</h1>
        <p className="text-[14px] text-gray-500 mb-6">Total debits must equal total credits before you can post.</p>

        <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-4 mb-6">
          <label className="text-[12px] font-semibold text-gray-600">Date
            <input type="date" className={`${input} mt-1`} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="text-[12px] font-semibold text-gray-600">Memo
            <input className={`${input} mt-1`} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="What is this entry for?" />
          </label>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="hidden md:grid grid-cols-[1.6fr_1fr_130px_130px_32px] gap-3 text-[11px] font-semibold uppercase tracking-wide text-gray-600 mb-2 px-1">
            <span>Account</span><span>Note</span><span>Debit</span><span>Credit</span><span />
          </div>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-2 md:grid-cols-[1.6fr_1fr_130px_130px_32px] gap-3 mb-3 items-center">
              <select aria-label={`Account, line ${i + 1}`} className={`${input} col-span-2 md:col-span-1`} value={l.accountId} onChange={(e) => setLine(i, { accountId: e.target.value })} disabled={loading}>
                <option value="">Choose an account</option>
                {active.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </select>
              <input aria-label={`Note, line ${i + 1}`} className={`${input} col-span-2 md:col-span-1`} placeholder="Note" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
              <input aria-label={`Debit, line ${i + 1}`} className={`${input} text-right`} placeholder="Debit" inputMode="decimal" value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? "" : l.credit })} />
              <input aria-label={`Credit, line ${i + 1}`} className={`${input} text-right`} placeholder="Credit" inputMode="decimal" value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? "" : l.debit })} />
              <button type="button" aria-label={`Remove line ${i + 1}`} disabled={lines.length <= 2} onClick={() => setLines((p) => p.filter((_, idx) => idx !== i))} className="text-gray-400 hover:text-red-600 disabled:opacity-30 text-[20px] leading-none">×</button>
            </div>
          ))}
          <button type="button" onClick={() => setLines((p) => [...p, emptyLine()])} className="text-brand-blue text-[13px] font-semibold">+ Add line</button>

          <div className="mt-4 pt-4 border-t border-gray-200 flex flex-wrap justify-end gap-x-8 gap-y-1 text-[14px]">
            <span>Debits <b>{formatMoney(totals.debit)}</b></span>
            <span>Credits <b>{formatMoney(totals.credit)}</b></span>
            <span className={totals.balanced ? "text-brand-success-dark font-semibold" : "text-[#bb433e] font-semibold"}>
              {totals.balanced ? "Balanced" : `Out by ${formatMoney(Math.abs(totals.difference))}`}
            </span>
          </div>
        </div>

        {error && <p role="alert" className="text-sm text-red-600 mt-4">{error}</p>}
        {problem && <p className="text-[13px] text-gray-500 mt-4">{problem}</p>}

        <div className="flex justify-end gap-3 mt-6">
          <button type="button" onClick={() => navigate("/accounting/journal-entries")} className="h-11 px-5 rounded-full border border-gray-300 text-[14px] font-semibold">Cancel</button>
          <button type="button" disabled={busy || !!problem} onClick={() => submit(false)} className="h-11 px-5 rounded-full border border-brand-blue text-brand-blue text-[14px] font-semibold disabled:opacity-40">Save draft</button>
          <button type="button" disabled={busy || !!problem || !totals.balanced} onClick={() => submit(true)} className="h-11 px-6 rounded-full bg-brand-blue text-white text-[14px] font-semibold disabled:opacity-40">{busy ? "Saving..." : "Post entry"}</button>
        </div>
      </div>
    </div>
  )
}
