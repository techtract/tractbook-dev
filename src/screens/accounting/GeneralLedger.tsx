import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { useChart } from "../../hooks/useChart"
import { TH, TD } from "../../components/ui/TableBits"
import { TYPE_SINGULAR, formatMoney, naturalBalance, toCents, withRunningBalance, type LedgerLine } from "../../lib/ledger"

interface RawLine {
  id: string
  account_id: string
  debit: number
  credit: number
  entry: { entry_date: string; entry_number: string; memo: string | null; status: string } | null
}

const yearStart = () => `${new Date().getFullYear()}-01-01`
const today = () => new Date().toISOString().slice(0, 10)

export default function GeneralLedger() {
  const navigate = useNavigate()
  const acct = useAccount()
  const { accounts, loading } = useChart(acct.businessId)

  const [accountId, setAccountId] = useState("")
  const [from, setFrom] = useState(yearStart())
  const [to, setTo] = useState(today())
  const [raw, setRaw] = useState<RawLine[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selected = accounts.find((a) => a.id === accountId) || null

  useEffect(() => {
    if (!acct.businessId || !accountId) {
      setRaw([])
      return
    }
    let stale = false
    setBusy(true)
    supabase
      .from("journal_lines")
      .select("id, account_id, debit, credit, entry:journal_entries!inner(entry_date, entry_number, memo, status)")
      .eq("business_id", acct.businessId)
      .eq("account_id", accountId)
      .eq("entry.status", "posted")
      .then(({ data, error: e }) => {
        if (stale) return
        setBusy(false)
        if (e) setError("Could not load the ledger.")
        else {
          setError(null)
          setRaw(((data || []) as unknown as RawLine[]).map((r) => ({ ...r, debit: Number(r.debit), credit: Number(r.credit) })))
        }
      })
    return () => {
      stale = true
    }
  }, [acct.businessId, accountId])

  const { opening, rows } = useMemo(() => {
    if (!selected) return { opening: 0, rows: [] }
    const all = raw
      .filter((r) => r.entry)
      .sort((a, b) => (a.entry!.entry_date + a.entry!.entry_number).localeCompare(b.entry!.entry_date + b.entry!.entry_number))
    let open = 0
    const inRange: LedgerLine[] = []
    for (const r of all) {
      const d = r.entry!.entry_date
      if (d < from) open += naturalBalance(selected.account_type, r.debit, r.credit)
      else if (d <= to) inRange.push({ id: r.id, date: d, entryNumber: r.entry!.entry_number, memo: r.entry!.memo, debit: r.debit, credit: r.credit })
    }
    return { opening: open, rows: withRunningBalance(selected.account_type, open, inRange) }
  }, [raw, selected, from, to])

  const input = "h-11 rounded-xl border border-gray-300 bg-white px-3 text-[14px]"

  return (
    <div className="tb-wide px-6 py-6 md:p-0">
      <div className="max-w-7xl">
        <button type="button" onClick={() => navigate("/accounting")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <h1 className="text-[26px] mb-1">General ledger</h1>
        <p className="text-[14px] text-gray-500 mb-5">Every posted entry for one account, with a running balance.</p>

        <div className="flex flex-wrap gap-3 mb-5">
          <select aria-label="Account" className={`${input} w-full md:w-80`} value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={loading}>
            <option value="">Choose an account</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
          </select>
          <input type="date" aria-label="From" className={input} value={from} onChange={(e) => setFrom(e.target.value)} />
          <input type="date" aria-label="To" className={input} value={to} onChange={(e) => setTo(e.target.value)} />
        </div>

        {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}

        {!selected ? (
          <div className="rounded-2xl border border-gray-200 bg-white py-16 px-6 text-center">
            <h2 className="text-xl mb-2">{accounts.length === 0 && !loading ? "No accounts yet" : "Choose an account"}</h2>
            <p className="text-gray-500 text-sm">
              {accounts.length === 0 && !loading ? "Set up your chart of accounts first." : "Its posted entries will show here."}
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
            <div className="px-4 py-3 border-b border-gray-200 flex flex-wrap justify-between gap-2">
              <span className="font-semibold">{selected.code} {selected.name} <span className="text-gray-400 font-normal">{TYPE_SINGULAR[selected.account_type]}</span></span>
              <span className="text-[13px] text-gray-600">Opening balance <b>{formatMoney(opening)}</b></span>
            </div>
            <table className="w-full min-w-[640px]">
              <thead>
                <tr>
                  <th className={TH}>Date</th><th className={TH}>Entry</th><th className={TH}>Memo</th>
                  <th className={`${TH} text-right`}>Debit</th><th className={`${TH} text-right`}>Credit</th><th className={`${TH} text-right`}>Balance</th>
                </tr>
              </thead>
              <tbody>
                {busy && <tr><td colSpan={6} className={`${TD} text-gray-500`}>Loading...</td></tr>}
                {!busy && rows.length === 0 && <tr><td colSpan={6} className={`${TD} text-gray-500`}>No posted entries in this period.</td></tr>}
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-gray-200">
                    <td className={TD}>{r.date}</td>
                    <td className={TD}>{r.entryNumber}</td>
                    <td className={`${TD} text-gray-600`}>{r.memo || "-"}</td>
                    <td className={`${TD} text-right`}>{r.debit > 0 ? formatMoney(toCents(r.debit)) : ""}</td>
                    <td className={`${TD} text-right`}>{r.credit > 0 ? formatMoney(toCents(r.credit)) : ""}</td>
                    <td className={`${TD} text-right font-semibold`}>{formatMoney(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-3 border-t border-gray-200 text-right text-[13px] text-gray-600">
              Closing balance <b>{formatMoney(rows.length ? rows[rows.length - 1].balance : opening)}</b>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
