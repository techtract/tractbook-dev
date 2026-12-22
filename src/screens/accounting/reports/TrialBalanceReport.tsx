import { useMemo, useState } from "react"
import { downloadText, formatMoney } from "../../../lib/ledger"
import { buildTrialBalance } from "../../../lib/reports"
import { TH, TD } from "../../../components/ui/TableBits"
import { useReportData } from "../../../hooks/useReportData"
import { inputCls, ReportShell, ReportState } from "./ReportShell"

export default function TrialBalanceReport() {
  const { accounts, lines, loading, error, empty } = useReportData()
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10))
  const tb = useMemo(() => buildTrialBalance(accounts, lines, to), [accounts, lines, to])

  function exportCsv() {
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const m = (c: number) => (c / 100).toFixed(2)
    const out = [["Account", "Debit", "Credit"], ...tb.rows.map((r) => [`${r.code} ${r.name}`, m(r.debit), m(r.credit)]), ["Total", m(tb.debit), m(tb.credit)]]
    downloadText(`trial-balance-${to}.csv`, out.map((r) => r.map(esc).join(",")).join("\n"))
  }

  return (
    <ReportShell
      title="Trial balance"
      blurb="Every account with its balance. Debits must equal credits."
      controls={
        <label className="flex items-center gap-2 text-[13px] text-gray-500">
          As of
          <input type="date" aria-label="As of" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      }
      onExport={exportCsv}
      canExport={!empty}
    >
      <ReportState loading={loading} error={error} empty={empty}>
        <div className="rounded-2xl border border-gray-200 bg-white overflow-x-auto">
          <table className="w-full min-w-[480px]">
            <thead>
              <tr><th className={TH}>Account</th><th className={`${TH} text-right`}>Debit</th><th className={`${TH} text-right`}>Credit</th></tr>
            </thead>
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
      </ReportState>
    </ReportShell>
  )
}
