// Report maths. Everything is in cents and works only from posted journal lines.
import { naturalBalance, toCents, type AccountType } from "./ledger"

export interface ReportAccount {
  id: string
  code: string
  name: string
  account_type: AccountType
}

export interface PostedLine {
  accountId: string
  date: string // YYYY-MM-DD
  debit: number
  credit: number
}

export interface ReportRow {
  id: string
  code: string
  name: string
  cents: number // natural direction
}

/** Debit and credit totals per account for lines dated from..to (both optional, inclusive). */
export function totalsByAccount(lines: PostedLine[], from?: string, to?: string) {
  const out = new Map<string, { debit: number; credit: number }>()
  for (const l of lines) {
    if (from && l.date < from) continue
    if (to && l.date > to) continue
    const t = out.get(l.accountId) || { debit: 0, credit: 0 }
    t.debit += toCents(l.debit)
    t.credit += toCents(l.credit)
    out.set(l.accountId, t)
  }
  return out
}

function rowsFor(accounts: ReportAccount[], totals: Map<string, { debit: number; credit: number }>, types: AccountType[]): ReportRow[] {
  return accounts
    .filter((a) => types.includes(a.account_type) && totals.has(a.id))
    .map((a) => {
      const t = totals.get(a.id)!
      return { id: a.id, code: a.code, name: a.name, cents: naturalBalance(a.account_type, t.debit / 100, t.credit / 100) }
    })
    .filter((r) => r.cents !== 0)
    .sort((a, b) => a.code.localeCompare(b.code))
}

const sum = (rows: ReportRow[]) => rows.reduce((s, r) => s + r.cents, 0)

export function buildPnl(accounts: ReportAccount[], lines: PostedLine[], from: string, to: string) {
  const totals = totalsByAccount(lines, from, to)
  const income = rowsFor(accounts, totals, ["income"])
  const cogs = rowsFor(accounts, totals, ["cogs"])
  const expenses = rowsFor(accounts, totals, ["expense"])
  const grossProfit = sum(income) - sum(cogs)
  return {
    income, cogs, expenses,
    totalIncome: sum(income), totalCogs: sum(cogs), totalExpenses: sum(expenses),
    grossProfit, netProfit: grossProfit - sum(expenses),
  }
}

/** Balance sheet as of a date. Profit not yet closed into equity is shown as "Current earnings". */
export function buildBalanceSheet(accounts: ReportAccount[], lines: PostedLine[], asOf: string) {
  const totals = totalsByAccount(lines, undefined, asOf)
  const assets = rowsFor(accounts, totals, ["asset"])
  const liabilities = rowsFor(accounts, totals, ["liability"])
  const equity = rowsFor(accounts, totals, ["equity"])
  const earnings = buildPnl(accounts, lines, "0000-01-01", asOf).netProfit
  const totalAssets = sum(assets)
  const totalLiabilities = sum(liabilities)
  const totalEquity = sum(equity) + earnings
  return {
    assets, liabilities, equity, earnings,
    totalAssets, totalLiabilities, totalEquity,
    balanced: totalAssets === totalLiabilities + totalEquity,
  }
}

export interface TrialRow {
  id: string
  code: string
  name: string
  debit: number // cents
  credit: number // cents
}

/** Every account's net balance placed in its debit or credit column. Totals must match. */
export function buildTrialBalance(accounts: ReportAccount[], lines: PostedLine[], asOf: string) {
  const totals = totalsByAccount(lines, undefined, asOf)
  const rows: TrialRow[] = []
  for (const a of accounts) {
    const t = totals.get(a.id)
    if (!t) continue
    const net = t.debit - t.credit
    if (net === 0) continue
    rows.push({ id: a.id, code: a.code, name: a.name, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 })
  }
  rows.sort((a, b) => a.code.localeCompare(b.code))
  const debit = rows.reduce((s, r) => s + r.debit, 0)
  const credit = rows.reduce((s, r) => s + r.credit, 0)
  return { rows, debit, credit, balanced: debit === credit }
}
