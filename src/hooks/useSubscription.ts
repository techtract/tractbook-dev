import { useCallback, useEffect, useState } from "react"
import { supabase } from "../lib/supabase"
import type { Subscription } from "../lib/billing"

// The business's plan. null while loading, when there is none, or if it can't be read,
// so a problem here never gets in the way of the rest of the app.
export function useSubscription(businessId: string | null, refreshKey?: string) {
  const [sub, setSub] = useState<Subscription | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!businessId) return
    try {
      const { data, error } = await supabase
        .from("business_subscriptions")
        .select("*")
        .eq("business_id", businessId)
        .maybeSingle()
      if (!error) setSub((data as Subscription) ?? null)
    } catch (e) {
      console.error("useSubscription: could not load the plan", e)
    }
    setLoading(false)
  }, [businessId])

  useEffect(() => {
    load()
  }, [load, refreshKey])

  return { sub, loading, reload: load }
}
