import { supabase } from "./supabase"

export interface Received {
  id: string
  amount: number
  method: string | null
  payment_date: string
  invoice: InvoiceRef
}

export interface InvoiceRef {
  id: string
  invoice_number: string
  currency: string | null
  customers: { name: string } | null
}

export type PaymentRow = Omit<Received, "invoice"> & { invoice_id: string }

const PAGE = 1000 // most rows Supabase returns in one request
const CHUNK = 100 // keeps the request address short

export function newestPayments(rows: PaymentRow[], invoices: InvoiceRef[], limit = 50): Received[] {
  const byId = new Map(invoices.map((i) => [i.id, i]))
  return rows
    .flatMap(({ invoice_id, ...p }) => {
      const invoice = byId.get(invoice_id)
      return invoice ? [{ ...p, invoice }] : []
    })
    .sort((a, b) => b.payment_date.localeCompare(a.payment_date))
    .slice(0, limit)
}

// The database has no link between payments and invoices, so they cannot be
// fetched in one joined query. Read the invoices first, then their payments.
export async function loadReceivedPayments(businessId: string): Promise<Received[]> {
  const invoices: InvoiceRef[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("invoices")
      .select("id, invoice_number, currency, customers(name)")
      .eq("business_id", businessId)
      .order("id")
      .range(from, from + PAGE - 1)
    if (error) throw error
    invoices.push(...((data || []) as unknown as InvoiceRef[]))
    if (!data || data.length < PAGE) break
  }

  const rows: PaymentRow[] = []
  for (let from = 0; from < invoices.length; from += CHUNK) {
    const { data, error } = await supabase
      .from("payments")
      .select("id, amount, method, payment_date, invoice_id")
      .in("invoice_id", invoices.slice(from, from + CHUNK).map((i) => i.id))
      .order("payment_date", { ascending: false })
      .limit(50)
    if (error) throw error
    rows.push(...((data || []) as PaymentRow[]))
  }

  return newestPayments(rows, invoices)
}
