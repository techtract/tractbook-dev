import { useEffect, useState } from "react"
import { supabase } from "../../lib/supabase"
import { invoiceState } from "../../lib/documentStatus"
import type { ReportAccount } from "../../lib/reports"
import {
  buildDaybook,
  type Daybook,
  type RawBankAccount,
  type RawEntry,
  type RawExpense,
  type RawInvoice,
  type RawPayment,
  type RawQuestion,
} from "../../lib/daybook"

// The words the database uses. If a status is ever renamed, change it here and nowhere else.
const ENTRY_POSTED = "posted"
const SUGGESTION_WAITING = "pending"
const EXPENSE_UNPAID = "unpaid"
const PAGE = 500

function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

// A failed query must not blank the whole dashboard: log it, use an empty list, and carry on.
function rows<T>(res: { data: unknown; error: { message: string } | null }, what: string, failed: string[]): T[] {
  if (res.error) {
    console.error(`Daybook: could not load ${what}`, res.error)
    failed.push(what)
    return []
  }
  return (res.data as T[] | null) || []
}

async function load(businessId: string): Promise<{ model: Daybook; failed: string[]; team: string[] }> {
  const failed: string[] = []

  const [bankRes, invRes, custRes, acctRes, expRes, sugRes, teamRes, entries] = await Promise.all([
    supabase
      .from("bank_accounts")
      .select("id, name, mask, type, subtype, current_balance, ledger_account_id")
      .eq("business_id", businessId)
      .eq("is_active", true),
    supabase.from("invoices").select("id, invoice_number, customer_id, status, due_date, total").eq("business_id", businessId),
    supabase.from("customers").select("id, name").eq("business_id", businessId),
    supabase.from("chart_of_accounts").select("id, code, name, account_type").eq("business_id", businessId),
    supabase
      .from("expenses")
      .select("id, vendor_name, document_date, total")
      .eq("business_id", businessId)
      .eq("payment_status", EXPENSE_UNPAID),
    supabase
      .from("transaction_suggestions")
      .select("id, bank_transaction_id, confidence", { count: "exact" })
      .eq("business_id", businessId)
      .eq("status", SUGGESTION_WAITING)
      .order("confidence", { ascending: true })
      .limit(3),
    supabase.from("business_members").select("role").eq("business_id", businessId).eq("status", "active"),
    loadEntries(businessId, failed),
  ])
  const team = rows<{ role: string }>(teamRes, "your team", failed).map((m) => m.role)

  const bank = rows<RawBankAccount>(bankRes, "bank accounts", failed)
  const invoices: RawInvoice[] = rows<Omit<RawInvoice, "overdue">>(invRes, "invoices", failed).map((i) => ({
    ...i,
    overdue: invoiceState(i.status, i.due_date) === "overdue",
  }))
  const customers: Record<string, string> = {}
  for (const c of rows<{ id: string; name: string | null }>(custRes, "customers", failed)) if (c.name) customers[c.id] = c.name
  const accounts = rows<ReportAccount>(acctRes, "the chart of accounts", failed)
  const expenses = rows<RawExpense>(expRes, "unpaid bills", failed)

  // Payments only matter for invoices that are still open.
  const openIds = invoices.filter((i) => !["draft", "paid", "void"].includes(i.status)).map((i) => i.id)
  const payments: RawPayment[] = []
  for (let i = 0; i < openIds.length; i += 200) {
    const res = await supabase.from("payments").select("invoice_id, amount").in("invoice_id", openIds.slice(i, i + 200))
    payments.push(...rows<RawPayment>(res, "payments", failed))
  }

  // Klara's questions: the bank rows she could not decide, lowest confidence first.
  const waiting = rows<{ id: string; bank_transaction_id: string | null; confidence: number | null }>(sugRes, "bank rows to review", failed)
  const pendingCount = sugRes.count ?? waiting.length
  const questions: RawQuestion[] = []
  const txIds = waiting.map((w) => w.bank_transaction_id).filter((x): x is string => !!x)
  if (txIds.length > 0) {
    const txRes = await supabase
      .from("bank_transactions")
      .select("id, name, merchant_name, amount, posted_date, bank_account_id")
      .in("id", txIds)
    const byId = new Map(
      rows<{ id: string; name: string | null; merchant_name: string | null; amount: number | string | null; posted_date: string | null; bank_account_id: string | null }>(
        txRes,
        "bank rows",
        failed
      ).map((t) => [t.id, t])
    )
    const accountName = new Map(bank.map((b) => [b.id, b.name]))
    for (const w of waiting) {
      const t = w.bank_transaction_id ? byId.get(w.bank_transaction_id) : undefined
      if (!t) continue
      questions.push({
        id: w.id,
        name: t.merchant_name || t.name || "Bank row",
        cents: Math.abs(Math.round(Number(t.amount) * 100)) || 0,
        date: t.posted_date,
        account: t.bank_account_id ? accountName.get(t.bank_account_id) || null : null,
      })
    }
  }

  const model = buildDaybook({ today: todayIso(), accounts, bank, invoices, payments, customers, expenses, entries, pendingCount, questions })
  return { model, failed, team }
}

async function loadEntries(businessId: string, failed: string[]): Promise<RawEntry[]> {
  const out: RawEntry[] = []
  for (let from = 0; ; from += PAGE) {
    const res = await supabase
      .from("journal_entries")
      .select("id, entry_number, entry_date, memo, journal_lines(account_id, debit, credit)")
      .eq("business_id", businessId)
      .eq("status", ENTRY_POSTED)
      .order("entry_date", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1)
    const page = rows<{ id: string; entry_number: string | null; entry_date: string; memo: string | null; journal_lines: RawEntry["lines"] | null }>(
      res,
      "journal entries",
      failed
    )
    for (const e of page) out.push({ id: e.id, entry_number: e.entry_number, entry_date: e.entry_date, memo: e.memo, lines: e.journal_lines || [] })
    if (page.length < PAGE) break
  }
  return out
}

export interface DaybookState {
  loading: boolean
  model: Daybook | null
  /** Names of the parts that could not be loaded, so the screen can say so plainly. */
  failed: string[]
  /** Roles of the active members (owner, admin, accountant ...). */
  team: string[]
}

export function useDaybookData(businessId: string | null): DaybookState {
  const [state, setState] = useState<DaybookState>({ loading: true, model: null, failed: [], team: [] })

  useEffect(() => {
    if (!businessId) return
    let cancelled = false
    load(businessId)
      .then(({ model, failed, team }) => {
        if (!cancelled) setState({ loading: false, model, failed, team })
      })
      .catch((err) => {
        console.error("Daybook: could not load", err)
        if (!cancelled) setState({ loading: false, model: null, failed: ["your books"], team: [] })
      })
    return () => {
      cancelled = true
    }
  }, [businessId])

  return state
}
