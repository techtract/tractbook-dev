import { useMemo, useState } from "react"
import { downloadText } from "../../../lib/ledger"
import { buildYear, mergeRows } from "../../../lib/statements"
import { useReportData } from "../../../hooks/useReportData"
import { ColHeads, Empty, Head, Line, Paper, ReportShell, ReportState, Sub, Total, YearPicker } from "./ReportShell"

export default function BalanceSheetReport() {
  const { accounts, lines, company, loading, error, empty } = useReportData()
  const [year, setYear] = useState(new Date().getFullYear())

  const cur = useMemo(() => buildYear(accounts, lines, year), [accounts, lines, year])
  const prev = useMemo(() => buildYear(accounts, lines, year - 1), [accounts, lines, year])

  const assets = mergeRows(cur.bs.assets, prev.bs.assets)
  const liabilities = mergeRows(cur.bs.liabilities, prev.bs.liabilities)
  const equity = mergeRows(cur.otherEquity, prev.otherEquity)

  const totalAssets = [cur.bs.totalAssets, prev.bs.totalAssets]
  const totalLiab = [cur.bs.totalLiabilities, prev.bs.totalLiabilities]
  const totalEquity = [cur.bs.totalEquity, prev.bs.totalEquity]

  function exportCsv() {
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const m = (c: number) => (c / 100).toFixed(2)
    const out: string[][] = [["Section", "Account", String(year), String(year - 1)]]
    const add = (section: string, rows: { code: string; name: string; a: number; b: number }[]) =>
      rows.forEach((r) => out.push([section, `${r.code} ${r.name}`.trim(), m(r.a), m(r.b)]))
    add("Assets", assets)
    out.push(["Assets", "Total assets", m(totalAssets[0]), m(totalAssets[1])])
    add("Liabilities", liabilities)
    out.push(["Liabilities", "Total liabilities", m(totalLiab[0]), m(totalLiab[1])])
    add("Equity", equity)
    out.push(["Equity", "Retained earnings", m(cur.re.closing), m(prev.re.closing)])
    out.push(["Equity", "Total equity", m(totalEquity[0]), m(totalEquity[1])])
    downloadText(`balance-sheet-${year}.csv`, out.map((r) => r.map(esc).join(",")).join("\n"))
  }

  return (
    <ReportShell
      title="Balance sheet"
      blurb="What you own, what you owe and what is left, at year end. Posted entries only."
      controls={<YearPicker year={year} onChange={setYear} />}
      onExport={exportCsv}
      canExport={!empty}
    >
      <ReportState loading={loading} error={error} empty={empty}>
        <Paper company={company} title="Balance Sheet" period={`As at December 31, ${year}`}>
          <ColHeads a={String(year)} b={String(year - 1)} />

          <Head label="Assets" />
          {assets.length === 0 && <Empty text="Nothing in this period" />}
          {assets.map((r) => <Line key={r.id} label={`${r.code} ${r.name}`} a={r.a} b={r.b} />)}
          <Sub label="Total assets" a={totalAssets[0]} b={totalAssets[1]} />

          <Head label="Liabilities" />
          {liabilities.length === 0 && <Empty text="Nothing in this period" />}
          {liabilities.map((r) => <Line key={r.id} label={`${r.code} ${r.name}`} a={r.a} b={r.b} />)}
          <Sub label="Total liabilities" a={totalLiab[0]} b={totalLiab[1]} />

          <Head label="Equity" />
          {equity.map((r) => <Line key={r.id} label={`${r.code} ${r.name}`} a={r.a} b={r.b} />)}
          <Line label="Retained earnings" a={cur.re.closing} b={prev.re.closing} />
          <Sub label="Total equity" a={totalEquity[0]} b={totalEquity[1]} />

          <Total label="Total liabilities and equity" a={totalLiab[0] + totalEquity[0]} b={totalLiab[1] + totalEquity[1]} />
        </Paper>
        <p className={`mt-3 text-[13px] font-semibold ${cur.bs.balanced ? "text-brand-success-dark" : "text-[#bb433e]"}`}>
          {cur.bs.balanced ? "Assets equal liabilities plus equity." : "Assets and liabilities plus equity do not match. Check your entries."}
        </p>
        <p className="mt-1 text-[12px] text-gray-500">Retained earnings include all profit to date, so the figure matches the income statement.</p>
      </ReportState>
    </ReportShell>
  )
}
