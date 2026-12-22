// Year-end statement maths. Built on the posted-line helpers in reports.ts. Everything is in cents.
import { naturalBalance } from "./ledger"
import { buildBalanceSheet, buildPnl, totalsByAccount, type PostedLine, type ReportAccount, type ReportRow } from "./reports"

const isRetained = (name: string) => /retained/i.test(name)
const isDividend = (name: string) => /dividend|draw|distribution/i.test(name)

export const sumRows = (rows: ReportRow[]) => rows.reduce((s, r) => s + r.cents, 0)

export interface MergedRow {
  id: string
  code: string
  name: string
  a: number // this year, cents
  b: number // last year, cents
}

/** Lines up this year's and last year's rows by account so both columns share one list. */
export function mergeRows(cur: ReportRow[], prev: ReportRow[]): MergedRow[] {
  const map = new Map<string, MergedRow>()
  for (const r of cur) map.set(r.id, { id: r.id, code: r.code, name: r.name, a: r.cents, b: 0 })
  for (const r of prev) {
    const m = map.get(r.id)
    if (m) m.b = r.cents
    else map.set(r.id, { id: r.id, code: r.code, name: r.name, a: 0, b: r.cents })
  }
  return [...map.values()].sort((x, y) => x.code.localeCompare(y.code))
}

export const sumMerged = (rows: MergedRow[], key: "a" | "b") => rows.reduce((s, r) => s + r[key], 0)

export interface YearStatements {
  year: number
  from: string
  to: string
  pnl: ReturnType<typeof buildPnl>
  bs: ReturnType<typeof buildBalanceSheet>
  /** Equity accounts other than retained earnings and dividends or draws (share capital and so on). */
  otherEquity: ReportRow[]
  /** Retained earnings roll-forward for the year. All cents. */
  re: { opening: number; netIncome: number; dividends: number; other: number; closing: number }
}

export function buildYear(accounts: ReportAccount[], lines: PostedLine[], year: number): YearStatements {
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  const pnl = buildPnl(accounts, lines, from, to)
  const bs = buildBalanceSheet(accounts, lines, to)
  const prior = buildBalanceSheet(accounts, lines, `${year - 1}-12-31`)

  const keep = (rows: ReportRow[]) => rows.filter((r) => !isRetained(r.name) && !isDividend(r.name))
  const otherEquity = keep(bs.equity)

  // Everything in equity that is not share capital and the like, plus all profit to date, is retained earnings.
  const closing = bs.totalEquity - sumRows(otherEquity)
  const opening = prior.totalEquity - sumRows(keep(prior.equity))

  const moved = totalsByAccount(lines, from, to)
  let dividends = 0 // paid out this year, shown as a positive amount
  for (const a of accounts) {
    if (a.account_type !== "equity" || !isDividend(a.name)) continue
    const t = moved.get(a.id)
    if (t) dividends -= naturalBalance("equity", t.debit / 100, t.credit / 100)
  }

  const netIncome = pnl.netProfit
  // Anything else that touched retained earnings (manual adjustments, year-end closing entries).
  const other = closing - opening - netIncome + dividends

  return { year, from, to, pnl, bs, otherEquity, re: { opening, netIncome, dividends, other, closing } }
}
