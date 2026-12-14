import { useEffect, useState } from "react"
import { connectState, loadConnectStatus } from "../lib/connect"

// Asked once per business; finishing Stripe setup reloads the page, which clears it.
const answers = new Map<string, boolean>()

/** True only when this person can set up payments and that isn't done yet. */
export function useCanSetUpPayments(businessId: string | null, role: string) {
  const allowed = !!businessId && (role === "owner" || role === "admin")
  const [needed, setNeeded] = useState<{ id: string; value: boolean } | null>(null)

  useEffect(() => {
    if (!allowed || !businessId) return
    const known = answers.get(businessId)
    if (known !== undefined) {
      setNeeded({ id: businessId, value: known })
      return
    }
    let cancelled = false
    loadConnectStatus().then(({ status }) => {
      if (!status) return // couldn't check: better no box than a wrong one
      const state = connectState(status)
      const value = state === "not_connected" || state === "unfinished"
      if (value === false) answers.set(businessId, value)
      if (!cancelled) setNeeded({ id: businessId, value })
    })
    return () => {
      cancelled = true
    }
  }, [allowed, businessId])

  return allowed && needed?.id === businessId && needed.value
}
