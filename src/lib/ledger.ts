// Accounting helpers shared by the Chart of accounts, Journal entries and General ledger screens.
// Money is handled in whole cents so adding up never drifts (0.1 + 0.2 problems).

export type AccountType = "asset" | "liability" | "equity" | "income" | "cogs" | "expense"

export const TYPE_ORDER: AccountType[] = ["asset", "liability", "equity", "income", "cogs", "expense"]

export const TYPE_LABEL: Record<AccountType, string> = {
  asset: "Assets",
  liability: "Liabilities",
  equity: "Equity",
  income: "Income",
  cogs: "Cost of goods sold",
  expense: "Expenses",
}

export const TYPE_SINGULAR: Record<AccountType, string> = {
  asset: "Asset",
  liability: "Liability",
  equity: "Equity",
  income: "Income",
  cogs: "Cost of goods sold",
  expense: "Expense",
}

export function toCents(value: number | string | null | undefined): number {
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(n * 100) : 0
}

export function fromCents(cents: number): number {
  return cents / 100
}

/** Assets, cost of goods sold and expenses grow with debits. The rest grow with credits. */
export function isDebitNormal(type: AccountType): boolean {
  return type === "asset" || type === "cogs" || type === "expense"
}

/** Balance in the account's natural direction: positive means "the usual side". */
export function naturalBalance(type: AccountType, debit: number, credit: number): number {
  return isDebitNormal(type) ? toCents(debit) - toCents(credit) : toCents(credit) - toCents(debit)
}

export interface DraftLine {
  accountId: string
  debit: string
  credit: string
  description: string
}

export function emptyLine(): DraftLine {
  return { accountId: "", debit: "", credit: "", description: "" }
}

export interface EntryTotals {
  debit: number // cents
  credit: number // cents
  difference: number // cents, debit minus credit
  balanced: boolean
}

export function entryTotals(lines: DraftLine[]): EntryTotals {
  let debit = 0
  let credit = 0
  for (const l of lines) {
    debit += toCents(l.debit)
    credit += toCents(l.credit)
  }
  return { debit, credit, difference: debit - credit, balanced: debit > 0 && debit === credit }
}

/** Lines that carry an account and exactly one positive amount. */
export function usableLines(lines: DraftLine[]): DraftLine[] {
  return lines.filter((l) => {
    const d = toCents(l.debit)
    const c = toCents(l.credit)
    return l.accountId && ((d > 0 && c === 0) || (c > 0 && d === 0))
  })
}

/** Returns a plain-words problem with the entry, or null when it can be saved as a draft. */
export function entryProblem(lines: DraftLine[], date: string): string | null {
  if (!date) return "Choose a date."
  for (const l of lines) {
    if (toCents(l.debit) > 0 && toCents(l.credit) > 0) return "A line can have a debit or a credit, not both."
    if ((toCents(l.debit) > 0 || toCents(l.credit) > 0) && !l.accountId) return "Choose an account for every line with an amount."
  }
  if (usableLines(lines).length < 2) return "Add at least two lines with an account and an amount."
  return null
}

export interface LedgerLine {
  id: string
  date: string
  entryNumber: string
  memo: string | null
  debit: number
  credit: number
}

export interface LedgerRow extends LedgerLine {
  balance: number // cents, natural direction
}

/** Running balance down a list of lines that is already in date order. */
export function withRunningBalance(type: AccountType, openingCents: number, lines: LedgerLine[]): LedgerRow[] {
  let running = openingCents
  return lines.map((l) => {
    running += naturalBalance(type, l.debit, l.credit)
    return { ...l, balance: running }
  })
}

export function formatMoney(cents: number): string {
  const abs = Math.abs(cents) / 100
  const text = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(abs)
  return cents < 0 ? `-${text}` : text
}

export function accountsToCsv(rows: { code: string; name: string; type: string; tag: string | null; balance: number; active: boolean }[]): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const head = ["Code", "Name", "Type", "Tag", "Balance", "Active"].join(",")
  const body = rows.map((r) => [r.code, r.name, r.type, r.tag || "", (r.balance / 100).toFixed(2), r.active ? "Yes" : "No"].map(esc).join(","))
  return [head, ...body].join("\n")
}

export function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }))
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
