import { useCallback, useEffect, useState } from "react"
import { supabase } from "../lib/supabase"
import type { AccountType } from "../lib/ledger"

export interface Account {
  id: string
  code: string
  name: string
  description: string | null
  account_type: AccountType
  tag: string | null
  is_system: boolean
  is_active: boolean
  ai_confidence: number | null
  debit_total: number
  credit_total: number
}

/** The chart of accounts with each account's posted debit and credit totals. */
export function useChart(businessId: string | null) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!businessId) return
    const [a, b] = await Promise.all([
      supabase
        .from("chart_of_accounts")
        .select("id, code, name, description, account_type, tag, is_system, is_active, ai_confidence")
        .eq("business_id", businessId)
        .order("code", { ascending: true }),
      supabase.from("account_balances").select("account_id, debit_total, credit_total").eq("business_id", businessId),
    ])
    if (a.error || b.error) {
      setError("Could not load the chart of accounts.")
    } else {
      setError(null)
      const totals = new Map((b.data || []).map((r) => [r.account_id as string, r]))
      setAccounts(
        (a.data || []).map((r) => {
          const t = totals.get(r.id as string)
          return { ...(r as Omit<Account, "debit_total" | "credit_total">), debit_total: Number(t?.debit_total || 0), credit_total: Number(t?.credit_total || 0) }
        })
      )
    }
    setLoading(false)
  }, [businessId])

  useEffect(() => {
    reload()
  }, [reload])

  return { accounts, loading, error, reload }
}
