// Daybook maths: turns the raw rows the dashboard loads into the numbers it shows.
// Pure functions only (no database calls), so every figure can be tested. Money is in whole cents.
import { naturalBalance, toCents } from "./ledger"
import { buildPnl, totalsByAccount, type PostedLine, type ReportAccount } from "./reports"

type Num = number | string | null | undefined

export interface RawBankAccount {
  id: string
  name: string
  mask: string | null
  type: string | null
  subtype: string | null
  current_balance: Num
  ledger_account_id: string | null
}
export interface RawInvoice {
  id: string
  invoice_number: string | null
  customer_id: string | null
  status: string
  due_date: string | null
  total: Num
  /** Worked out by the loader with the app's own invoiceState(), so Daybook agrees with the invoice screens. */
  overdue: boolean
}
export interface RawPayment {
  invoice_id: string
  amount: Num
}
export interface RawExpense {
  id: string
  vendor_name: string | null
  document_date: string | null
  total: Num
}
export interface RawEntry {
  id: string
  entry_number: string | null
  entry_date: string
  memo: string | null
  lines: { account_id: string; debit: Num; credit: Num }[]
}
export interface RawQuestion {
  id: string
  name: string
  cents: number
  date: string | null
  account: string | null
}

export interface DaybookInput {
  today: string // YYYY-MM-DD
  accounts: ReportAccount[]
  bank: RawBankAccount[]
  invoices: RawInvoice[]
  payments: RawPayment[]
  customers: Record<string, string>
  expenses: RawExpense[]
  entries: RawEntry[]
  pendingCount: number
  questions: RawQuestion[]
}

export interface ListItem {
  key: string
  label: string
  sub: string
  cents: number
  tone: "late" | "normal"
  path: string
}

export interface MonthPoint {
  key: string // YYYY-MM
  label: string // Jul
  income: number
  spent: number
  profit: number
  cashIn: number
  cashOut: number
}

export interface PeriodTotals {
  earned: number
  spent: number
  profit: number
}

export interface Daybook {
  bank: { id: string; name: string; mask: string | null; kind: "cash" | "credit" | "other"; subtype: string; cents: number }[]
  cashInBank: number
  hasBank: boolean
  receivable: { cents: number; overdueCents: number; notDueCents: number; count: number; overdueCount: number }
  payable: { cents: number; count: number }
  invoiceStatus: { paid: number; sent: number; overdue: number; draft: number; total: number }
  list: ListItem[]
  months: MonthPoint[]
  cashBasis: "bank" | "books"
  business: {
    year: { now: PeriodTotals; before: PeriodTotals }
    month: { now: PeriodTotals; before: PeriodTotals }
  }
  where: { name: string; cents: number }[]
  whereTotal: number
  gst: null | { collected: number; paid: number; toRemit: number; label: string }
  latest: { id: string; label: string; sub: string; cents: number }[]
  review: { count: number; items: RawQuestion[] }
  monthLabel: string
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return ""
  const [, m, d] = iso.slice(0, 10).split("-")
  const mi = Number(m) - 1
  if (!(mi >= 0 && mi < 12) || !d) return ""
  return `${MONTHS[mi]} ${Number(d)}`
}

function daysInMonth(year: number, month1: number) {
  return new Date(year, month1, 0).getDate()
}

const pad = (n: number) => String(n).padStart(2, "0")

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.UTC(+fromIso.slice(0, 4), +fromIso.slice(5, 7) - 1, +fromIso.slice(8, 10))
  const b = Date.UTC(+toIso.slice(0, 4), +toIso.slice(5, 7) - 1, +toIso.slice(8, 10))
  return Math.round((b - a) / 86400000)
}

/** The last n month keys (YYYY-MM), oldest first, ending with today's month. */
export function monthKeys(today: string, n: number): string[] {
  let y = +today.slice(0, 4)
  let m = +today.slice(5, 7)
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    out.unshift(`${y}-${pad(m)}`)
    m -= 1
    if (m === 0) {
      m = 12
      y -= 1
    }
  }
  return out
}

const CASH_TYPES = new Set(["depository"])
const kindOf = (type: string | null): "cash" | "credit" | "other" => {
  const t = (type || "").toLowerCase()
  if (CASH_TYPES.has(t)) return "cash"
  if (t === "credit") return "credit"
  return "other"
}

const OPEN_EXCLUDED = new Set(["draft", "paid", "void"])
const TAX_PAYABLE = /gst|hst/i
const TAX_RECEIVABLE = /gst|hst|itc|input tax/i

export function buildDaybook(input: DaybookInput): Daybook {
  const { today, accounts, entries } = input
  const year = +today.slice(0, 4)
  const monthNo = +today.slice(5, 7)
  const day = +today.slice(8, 10)

  // ---- Posted lines (void and draft entries are filtered out by the loader) ----
  const lines: PostedLine[] = []
  for (const e of entries) {
    for (const l of e.lines) {
      lines.push({ accountId: l.account_id, date: e.entry_date, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })
    }
  }

  // ---- Your accounts ----
  const bank = input.bank.map((b) => ({
    id: b.id,
    name: b.name,
    mask: b.mask,
    kind: kindOf(b.type),
    subtype: b.subtype || b.type || "",
    cents: toCents(b.current_balance),
  }))
  const cashInBank = bank.filter((b) => b.kind === "cash").reduce((s, b) => s + b.cents, 0)

  // ---- Invoices ----
  const paidBy = new Map<string, number>()
  for (const p of input.payments) paidBy.set(p.invoice_id, (paidBy.get(p.invoice_id) || 0) + toCents(p.amount))

  const open = input.invoices
    .filter((i) => !OPEN_EXCLUDED.has(i.status))
    .map((i) => ({ inv: i, balance: Math.max(0, toCents(i.total) - (paidBy.get(i.id) || 0)) }))
    .filter((x) => x.balance > 0)

  const receivable = {
    cents: open.reduce((s, x) => s + x.balance, 0),
    overdueCents: open.filter((x) => x.inv.overdue).reduce((s, x) => s + x.balance, 0),
    notDueCents: open.filter((x) => !x.inv.overdue).reduce((s, x) => s + x.balance, 0),
    count: open.length,
    overdueCount: open.filter((x) => x.inv.overdue).length,
  }

  const invoiceStatus = { paid: 0, sent: 0, overdue: 0, draft: 0, total: 0 }
  for (const i of input.invoices) {
    if (i.status === "void") continue
    if (i.status === "paid") invoiceStatus.paid += 1
    else if (i.status === "draft") invoiceStatus.draft += 1
    else if (i.overdue) invoiceStatus.overdue += 1
    else invoiceStatus.sent += 1
  }
  invoiceStatus.total = invoiceStatus.paid + invoiceStatus.sent + invoiceStatus.overdue + invoiceStatus.draft

  // ---- Bills to pay: unpaid expenses ----
  const payable = {
    cents: input.expenses.reduce((s, e) => s + toCents(e.total), 0),
    count: input.expenses.length,
  }

  // ---- Your list: what to collect and what to pay, most urgent first ----
  const dueSort = (a: string | null, b: string | null) => (a || "9999").localeCompare(b || "9999")
  const collect: ListItem[] = [...open]
    .sort((a, b) => Number(b.inv.overdue) - Number(a.inv.overdue) || dueSort(a.inv.due_date, b.inv.due_date))
    .map(({ inv, balance }) => ({
      key: `inv-${inv.id}`,
      label: `Collect from ${input.customers[inv.customer_id || ""] || inv.invoice_number || "a customer"}`,
      sub: inv.overdue && inv.due_date ? `Overdue since ${daysBetween(inv.due_date, today)} days` : inv.due_date ? `Due ${shortDate(inv.due_date)}` : "No due date",
      cents: balance,
      tone: inv.overdue ? ("late" as const) : ("normal" as const),
      path: `/invoices/${inv.id}`,
    }))
  const pay: ListItem[] = [...input.expenses]
    .sort((a, b) => dueSort(a.document_date, b.document_date))
    .map((e) => ({
      key: `exp-${e.id}`,
      label: `Pay ${e.vendor_name || "a vendor"}`,
      sub: e.document_date ? `Bill dated ${shortDate(e.document_date)}` : "Unpaid bill",
      cents: toCents(e.total),
      tone: "normal" as const,
      path: "/ocr",
    }))
  let takeCollect = Math.min(collect.length, 3)
  let takePay = Math.min(pay.length, 2)
  if (takeCollect < 3) takePay = Math.min(pay.length, 5 - takeCollect)
  if (takePay < 2) takeCollect = Math.min(collect.length, 5 - takePay)
  const list = [...collect.slice(0, takeCollect), ...pay.slice(0, takePay)]

  // ---- Six months of figures ----
  const keys = monthKeys(today, 6)
  const cashIds = new Set(input.bank.filter((b) => kindOf(b.type) === "cash" && b.ledger_account_id).map((b) => b.ledger_account_id as string))
  const cashBasis: "bank" | "books" = cashIds.size > 0 ? "bank" : "books"
  const cashIn = new Map<string, number>()
  const cashOut = new Map<string, number>()
  if (cashBasis === "bank") {
    for (const e of entries) {
      const mine = e.lines.filter((l) => cashIds.has(l.account_id))
      if (mine.length === 0) continue
      // Money moved between two of the business's own bank accounts is not money in or out.
      if (new Set(mine.map((l) => l.account_id)).size >= 2) continue
      const k = e.entry_date.slice(0, 7)
      for (const l of mine) {
        cashIn.set(k, (cashIn.get(k) || 0) + toCents(l.debit))
        cashOut.set(k, (cashOut.get(k) || 0) + toCents(l.credit))
      }
    }
  }
  const months: MonthPoint[] = keys.map((k) => {
    const p = buildPnl(accounts, lines, `${k}-01`, `${k}-31`)
    const spent = p.totalCogs + p.totalExpenses
    return {
      key: k,
      label: MONTHS[+k.slice(5, 7) - 1],
      income: p.totalIncome,
      spent,
      profit: p.netProfit,
      cashIn: cashBasis === "bank" ? cashIn.get(k) || 0 : p.totalIncome,
      cashOut: cashBasis === "bank" ? cashOut.get(k) || 0 : spent,
    }
  })

  // ---- Your business: this period against the same stretch a year (or a month) earlier ----
  const totalsFor = (from: string, to: string): PeriodTotals => {
    const p = buildPnl(accounts, lines, from, to)
    return { earned: p.totalIncome, spent: p.totalCogs + p.totalExpenses, profit: p.netProfit }
  }
  const prevMonthY = monthNo === 1 ? year - 1 : year
  const prevMonthM = monthNo === 1 ? 12 : monthNo - 1
  const prevMonthDay = Math.min(day, daysInMonth(prevMonthY, prevMonthM))
  const business = {
    year: {
      now: totalsFor(`${year}-01-01`, today),
      before: totalsFor(`${year - 1}-01-01`, `${year - 1}-${pad(monthNo)}-${pad(Math.min(day, daysInMonth(year - 1, monthNo)))}`),
    },
    month: {
      now: totalsFor(`${year}-${pad(monthNo)}-01`, today),
      before: totalsFor(`${prevMonthY}-${pad(prevMonthM)}-01`, `${prevMonthY}-${pad(prevMonthM)}-${pad(prevMonthDay)}`),
    },
  }

  // ---- Where money went this month ----
  const monthTotals = totalsByAccount(lines, `${year}-${pad(monthNo)}-01`, today)
  const spend = accounts
    .filter((a) => a.account_type === "expense" || a.account_type === "cogs")
    .map((a) => {
      const t = monthTotals.get(a.id)
      return { name: a.name, cents: t ? naturalBalance(a.account_type, t.debit / 100, t.credit / 100) : 0 }
    })
    .filter((r) => r.cents > 0)
    .sort((a, b) => b.cents - a.cents)
  const top = spend.slice(0, 4)
  const rest = spend.slice(4).reduce((s, r) => s + r.cents, 0)
  const where = rest > 0 ? [...top, { name: "Other", cents: rest }] : top
  const whereTotal = spend.reduce((s, r) => s + r.cents, 0)

  // ---- GST/HST for the current quarter ----
  const qStartMonth = Math.floor((monthNo - 1) / 3) * 3 + 1
  const payableAccts = accounts.filter((a) => a.account_type === "liability" && TAX_PAYABLE.test(a.name))
  const receivableAccts = accounts.filter((a) => a.account_type === "asset" && TAX_RECEIVABLE.test(a.name))
  let gst: Daybook["gst"] = null
  if (payableAccts.length + receivableAccts.length > 0) {
    const q = totalsByAccount(lines, `${year}-${pad(qStartMonth)}-01`, today)
    const nat = (a: ReportAccount) => {
      const t = q.get(a.id)
      return t ? naturalBalance(a.account_type, t.debit / 100, t.credit / 100) : 0
    }
    const collected = payableAccts.reduce((s, a) => s + nat(a), 0)
    const paid = receivableAccts.reduce((s, a) => s + nat(a), 0)
    gst = { collected, paid, toRemit: collected - paid, label: `${MONTHS[qStartMonth - 1]} to ${MONTHS[qStartMonth + 1]}` }
  }

  // ---- Latest activity: newest posted entries ----
  const latest = [...entries]
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date) || (b.entry_number || "").localeCompare(a.entry_number || ""))
    .slice(0, 6)
    .map((e) => ({
      id: e.id,
      label: e.memo || e.entry_number || "Journal entry",
      sub: `${shortDate(e.entry_date)}${e.entry_number ? `, ${e.entry_number}` : ""}`,
      cents: e.lines.reduce((s, l) => s + toCents(l.debit), 0),
    }))

  return {
    bank,
    cashInBank,
    hasBank: bank.length > 0,
    receivable,
    payable,
    invoiceStatus,
    list,
    months,
    cashBasis,
    business,
    where,
    whereTotal,
    gst,
    latest,
    review: { count: input.pendingCount, items: input.questions },
    monthLabel: MONTHS[monthNo - 1],
  }
}

/** The line under the greeting. */
export function statusLine(pending: number): string {
  if (pending <= 0) return "Everything is posted"
  return `Everything is posted except ${pending} bank row${pending === 1 ? "" : "s"}`
}

export function percentChange(now: number, before: number): number | null {
  if (before === 0) return null
  return Math.round(((now - before) / Math.abs(before)) * 100)
}
