import { useMemo, useState } from "react"
import { downloadText } from "../../../lib/ledger"
import { buildYear, mergeRows } from "../../../lib/statements"
import { useReportData } from "../../../hooks/useReportData"
import { ColHeads, Empty, Head, Line, Paper, ReportShell, ReportState, Sub, Total, YearPicker } from "./ReportShell"

export default function IncomeStatementReport() {
  const { accounts, lines, company, loading, error, empty } = useReportData()
  const [year, setYear] = useState(new Date().getFullYear())

  const cur = useMemo(() => buildYear(accounts, lines, year), [accounts, lines, year])
  const prev = useMemo(() => buildYear(accounts, lines, year - 1), [accounts, lines, year])

  const income = mergeRows(cur.pnl.income, prev.pnl.income)
  const cogs = mergeRows(cur.pnl.cogs, prev.pnl.cogs)
  const expenses = mergeRows(cur.pnl.expenses, prev.pnl.expenses)
  const showCogs = cogs.length > 0
  const showOther = cur.re.other !== 0 || prev.re.other !== 0

  function exportCsv() {
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const m = (c: number) => (c / 100).toFixed(2)
    const out: string[][] = [["Section", "Account", String(year), String(year - 1)]]
    const add = (section: string, rows: { code: string; name: string; a: number; b: number }[]) =>
      rows.forEach((r) => out.push([section, `${r.code} ${r.name}`.trim(), m(r.a), m(r.b)]))
    add("Revenue", income)
    out.push(["Revenue", "Total revenue", m(cur.pnl.totalIncome), m(prev.pnl.totalIncome)])
    add("Cost of goods sold", cogs)
    add("Expenses", expenses)
    out.push(["Expenses", "Total expenses", m(cur.pnl.totalExpenses), m(prev.pnl.totalExpenses)])
    out.push(["", "Net income", m(cur.pnl.netProfit), m(prev.pnl.netProfit)])
    out.push(["Retained earnings", "Opening balance", m(cur.re.opening), m(prev.re.opening)])
    out.push(["Retained earnings", "Net income", m(cur.re.netIncome), m(prev.re.netIncome)])
    out.push(["Retained earnings", "Dividends and draws", m(-cur.re.dividends), m(-prev.re.dividends)])
    out.push(["Retained earnings", "Other adjustments", m(cur.re.other), m(prev.re.other)])
    out.push(["Retained earnings", "Closing balance", m(cur.re.closing), m(prev.re.closing)])
    downloadText(`income-statement-${year}.csv`, out.map((r) => r.map(esc).join(",")).join("\n"))
  }

  return (
    <ReportShell
      title="Income statement and retained earnings"
      blurb="The year's profit, rolled straight into retained earnings. Posted entries only."
      controls={<YearPicker year={year} onChange={setYear} />}
      onExport={exportCsv}
      canExport={!empty}
    >
      <ReportState loading={loading} error={error} empty={empty}>
        <Paper company={company} title="Income Statement and Retained Earnings" period={`For the year ended December 31, ${year}`}>
          <ColHeads a={String(year)} b={String(year - 1)} />

          <Head label="Revenue" />
          {income.length === 0 && <Empty text="Nothing in this period" />}
          {income.map((r) => <Line key={r.id} label={`${r.code} ${r.name}`} a={r.a} b={r.b} />)}
          <Sub label="Total revenue" a={cur.pnl.totalIncome} b={prev.pnl.totalIncome} />

          {showCogs && (
            <>
              <Head label="Cost of goods sold" />
              {cogs.map((r) => <Line key={r.id} label={`${r.code} ${r.name}`} a={r.a} b={r.b} />)}
              <Sub label="Gross profit" a={cur.pnl.grossProfit} b={prev.pnl.grossProfit} />
            </>
          )}

          <Head label="Expenses" />
          {expenses.length === 0 && <Empty text="Nothing in this period" />}
          {expenses.map((r) => <Line key={r.id} label={`${r.code} ${r.name}`} a={r.a} b={r.b} />)}
          <Sub label="Total expenses" a={cur.pnl.totalExpenses} b={prev.pnl.totalExpenses} />

          <Total label="Net income (loss) for the year" a={cur.pnl.netProfit} b={prev.pnl.netProfit} />

          <Head label="Retained earnings" />
          <Line label={`Opening balance, January 1`} a={cur.re.opening} b={prev.re.opening} />
          <Line label="Add: net income (loss) for the year" a={cur.re.netIncome} b={prev.re.netIncome} />
          <Line label="Less: dividends and draws" a={-cur.re.dividends} b={-prev.re.dividends} />
          {showOther && <Line label="Other adjustments" a={cur.re.other} b={prev.re.other} />}
          <Sub label="Retained earnings, December 31" a={cur.re.closing} b={prev.re.closing} />
        </Paper>
        <p className="mt-3 text-[12px] text-gray-500">The closing balance is the retained earnings figure on the balance sheet. Dividends and draws are taken from equity accounts with those words in the name.</p>
      </ReportState>
    </ReportShell>
  )
}
