import { useEffect, useMemo, useState, type ReactNode } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { useChart } from "../../hooks/useChart"
import { TH, TD } from "../../components/ui/TableBits"
import { downloadText, formatMoney } from "../../lib/ledger"
import { buildBalanceSheet, buildPnl, buildTrialBalance, type PostedLine, type ReportRow } from "../../lib/reports"

type Tab = "pnl" | "bs" | "tb"
const TABS: { key: Tab; label: string }[] = [
  { key: "pnl", label: "Profit and loss" },
  { key: "bs", label: "Balance sheet" },
  { key: "tb", label: "Trial balance" },
]

const today = () => new Date().toISOString().slice(0, 10)
const yearStart = () => `${new Date().getFullYear()}-01-01`

function Section({ title, rows, total, totalLabel }: { title: string; rows: ReportRow[]; total: number; totalLabel: string }) {
  return (
    <>
      <tr><td colSpan={2} className="px-4 pt-4 pb-1 text-[12px] font-semibold uppercase tracking-wide text-gray-500">{title}</td></tr>
      {rows.length === 0 && <tr><td colSpan={2} className="px-4 py-1.5 text-[13px] text-gray-400">Nothing in this period</td></tr>}
      {rows.map((r) => (
        <tr key={r.id}>
          <td className="px-4 py-1.5 text-[14px]">{r.code} {r.name}</td>
          <td className="px-4 py-1.5 text-[14px] text-right">{formatMoney(r.cents)}</td>
        </tr>
      ))}
      <tr className="border-t border-gray-200">
        <td className="px-4 py-2 text-[14px] font-semibold">{totalLabel}</td>
        <td className="px-4 py-2 text-[14px] font-semibold text-right">{formatMoney(total)}</td>
      </tr>
    </>
  )
}

function Grand({ label, cents }: { label: string; cents: number }) {
  return (
    <tr className="bg-gray-50 border-t border-gray-300">
      <td className="px-4 py-3 text-[15px] font-bold">{label}</td>
      <td className="px-4 py-3 text-[15px] font-bold text-right">{formatMoney(cents)}</td>
    </tr>
  )
}

function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto"><table className="w-full min-w-[420px]"><tbody>{children}</tbody></table></div>
}

export default function Reports() {
  const navigate = useNavigate()
  const acct = useAccount()
  const { accounts, loading } = useChart(acct.businessId)

  const [tab, setTab] = useState<Tab>("pnl")
  const [from, setFrom] = useState(yearStart())
  const [to, setTo] = useState(today())
  const [lines, setLines] = useState<PostedLine[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!acct.businessId) return
    let stale = false
    setBusy(true)
    supabase
      .from("journal_lines")
      .select("account_id, debit, credit, entry:journal_entries!inner(entry_date, status)")
      .eq("business_id", acct.businessId)
      .eq("entry.status", "posted")
      .range(0, 9999)
      .then(({ data, error: e }) => {
        if (stale) return
        setBusy(false)
        if (e) {
          setError("Could not load the reports.")
          return
        }
        setError(null)
        setLines(
          ((data || []) as unknown as { account_id: string; debit: number; credit: number; entry: { entry_date: string } | null }[])
            .filter((r) => r.entry)
            .map((r) => ({ accountId: r.account_id, date: r.entry!.entry_date, debit: Number(r.debit), credit: Number(r.credit) }))
        )
      })
    return () => {
      stale = true
    }
  }, [acct.businessId])

  const pnl = useMemo(() => buildPnl(accounts, lines, from, to), [accounts, lines, from, to])
  const bs = useMemo(() => buildBalanceSheet(accounts, lines, to), [accounts, lines, to])
  const tb = useMemo(() => buildTrialBalance(accounts, lines, to), [accounts, lines, to])

  function exportCsv() {
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const money = (c: number) => (c / 100).toFixed(2)
    let out: string[][] = []
    if (tab === "pnl") {
      out = [["Section", "Account", "Amount"],
        ...pnl.income.map((r) => ["Income", `${r.code} ${r.name}`, money(r.cents)]),
        ...pnl.cogs.map((r) => ["Cost of goods sold", `${r.code} ${r.name}`, money(r.cents)]),
        ...pnl.expenses.map((r) => ["Expenses", `${r.code} ${r.name}`, money(r.cents)]),
        ["", "Net profit", money(pnl.netProfit)]]
    } else if (tab === "bs") {
      out = [["Section", "Account", "Amount"],
        ...bs.assets.map((r) => ["Assets", `${r.code} ${r.name}`, money(r.cents)]),
        ...bs.liabilities.map((r) => ["Liabilities", `${r.code} ${r.name}`, money(r.cents)]),
        ...bs.equity.map((r) => ["Equity", `${r.code} ${r.name}`, money(r.cents)]),
        ["Equity", "Current earnings", money(bs.earnings)]]
    } else {
      out = [["Account", "Debit", "Credit"], ...tb.rows.map((r) => [`${r.code} ${r.name}`, money(r.debit), money(r.credit)]), ["Total", money(tb.debit), money(tb.credit)]]
    }
    downloadText(`${tab}-${to}.csv`, out.map((r) => r.map(esc).join(",")).join("\n"))
  }

  const input = "h-11 rounded-xl border border-gray-300 bg-white px-3 text-[14px]"
  const empty = !loading && !busy && lines.length === 0

  return (
    <div className="tb-wide px-6 py-6 md:p-0">
      <div className="max-w-4xl">
        <button type="button" onClick={() => navigate("/accounting")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div>
            <h1 className="text-[26px]">Reports</h1>
            <p className="text-[14px] text-gray-500">Worked out from posted journal entries only. Drafts and voided entries are left out.</p>
          </div>
          <button type="button" onClick={exportCsv} disabled={empty} className="h-11 px-5 rounded-full border border-gray-300 bg-white text-[14px] font-semibold disabled:opacity-40">Export CSV</button>
        </div>

        <div className="flex flex-wrap items-center gap-3 mb-5">
          <div className="flex gap-1.5">
            {TABS.map((t) => (
              <button key={t.key} type="button" onClick={() => setTab(t.key)}
                className={`h-9 px-4 rounded-full text-[13px] font-semibold ${tab === t.key ? "bg-brand-blue text-white" : "bg-white border border-gray-300 text-gray-700"}`}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 md:ml-auto">
            {tab === "pnl" && (<><input type="date" aria-label="From" className={input} value={from} onChange={(e) => setFrom(e.target.value)} /><span className="text-gray-400">to</span></>)}
            {tab !== "pnl" && <span className="text-[13px] text-gray-500">As of</span>}
            <input type="date" aria-label={tab === "pnl" ? "To" : "As of"} className={input} value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>

        {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}

        {loading || busy || acct.loading ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : empty ? (
          <div className="rounded-2xl border border-gray-200 bg-white py-16 px-6 text-center">
            <h2 className="text-xl mb-2">Nothing to report yet</h2>
            <p className="text-gray-500 text-sm max-w-md mx-auto">Post a journal entry and your reports will fill in.</p>
          </div>
        ) : tab === "pnl" ? (
          <Card>
            <Section title="Income" rows={pnl.income} total={pnl.totalIncome} totalLabel="Total income" />
            <Section title="Cost of goods sold" rows={pnl.cogs} total={pnl.totalCogs} totalLabel="Total cost of goods sold" />
            <Grand label="Gross profit" cents={pnl.grossProfit} />
            <Section title="Expenses" rows={pnl.expenses} total={pnl.totalExpenses} totalLabel="Total expenses" />
            <Grand label="Net profit" cents={pnl.netProfit} />
          </Card>
        ) : tab === "bs" ? (
          <>
            <Card>
              <Section title="Assets" rows={bs.assets} total={bs.totalAssets} totalLabel="Total assets" />
              <Section title="Liabilities" rows={bs.liabilities} total={bs.totalLiabilities} totalLabel="Total liabilities" />
              <Section title="Equity" rows={[...bs.equity, { id: "earn", code: "", name: "Current earnings", cents: bs.earnings }]} total={bs.totalEquity} totalLabel="Total equity" />
              <Grand label="Liabilities + equity" cents={bs.totalLiabilities + bs.totalEquity} />
            </Card>
            <p className={`mt-3 text-[13px] font-semibold ${bs.balanced ? "text-brand-success-dark" : "text-[#bb433e]"}`}>
              {bs.balanced ? "Assets equal liabilities plus equity." : "Assets and liabilities plus equity do not match. Check your entries."}
            </p>
          </>
        ) : (
          <>
            <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
              <table className="w-full min-w-[480px]">
                <thead><tr><th className={TH}>Account</th><th className={`${TH} text-right`}>Debit</th><th className={`${TH} text-right`}>Credit</th></tr></thead>
                <tbody>
                  {tb.rows.map((r) => (
                    <tr key={r.id} className="border-t border-gray-200">
                      <td className={TD}>{r.code} {r.name}</td>
                      <td className={`${TD} text-right`}>{r.debit ? formatMoney(r.debit) : ""}</td>
                      <td className={`${TD} text-right`}>{r.credit ? formatMoney(r.credit) : ""}</td>
                    </tr>
                  ))}
                  <tr className="bg-gray-50 border-t border-gray-300 font-bold">
                    <td className={TD}>Total</td>
                    <td className={`${TD} text-right`}>{formatMoney(tb.debit)}</td>
                    <td className={`${TD} text-right`}>{formatMoney(tb.credit)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className={`mt-3 text-[13px] font-semibold ${tb.balanced ? "text-brand-success-dark" : "text-[#bb433e]"}`}>
              {tb.balanced ? "Debits equal credits." : "Debits and credits do not match."}
            </p>
          </>
        )}
      </div>
    </div>
  )
}
