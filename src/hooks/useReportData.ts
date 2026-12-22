import { useEffect, useState } from "react"
import { supabase } from "../lib/supabase"
import { useAccount } from "./useAccount"
import { useChart } from "./useChart"
import type { PostedLine } from "../lib/reports"

/** Posted journal lines, the chart of accounts and the business name, for the report screens. */
export function useReportData() {
  const acct = useAccount()
  const { accounts, loading: chartLoading } = useChart(acct.businessId)
  const [lines, setLines] = useState<PostedLine[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [company, setCompany] = useState("Your business")

  useEffect(() => {
    if (!acct.businessId) return
    let stale = false
    setBusy(true)
    supabase
      .from("journal_lines")
      .select("account_id, debit, credit, entry:journal_entries!inner(entry_date, status)")
      .eq("business_id", acct.businessId)
      .eq("entry.status", "posted")
      .range(0, 9999)
      .then(({ data, error: e }) => {
        if (stale) return
        setBusy(false)
        if (e) {
          setError("Could not load the reports.")
          return
        }
        setError(null)
        setLines(
          ((data || []) as unknown as { account_id: string; debit: number; credit: number; entry: { entry_date: string } | null }[])
            .filter((r) => r.entry)
            .map((r) => ({ accountId: r.account_id, date: r.entry!.entry_date, debit: Number(r.debit), credit: Number(r.credit) }))
        )
      })
    return () => {
      stale = true
    }
  }, [acct.businessId])

  useEffect(() => {
    if (!acct.businessId) return
    let stale = false
    supabase
      .from("businesses")
      .select("*")
      .eq("id", acct.businessId)
      .maybeSingle()
      .then(({ data }) => {
        if (stale || !data) return
        const d = data as Record<string, unknown>
        const name = d.legal_name || d.name || d.business_name
        if (typeof name === "string" && name) setCompany(name)
      })
    return () => {
      stale = true
    }
  }, [acct.businessId])

  const loading = chartLoading || busy || acct.loading
  return { acct, accounts, lines, company, loading, error, empty: !loading && lines.length === 0 }
}
