// Rules that decide how much Klara's suggestions can be trusted.
// The same constants and functions are copied in supabase/functions/klara-classify/index.ts
// (edge functions cannot import from src). Change both together.
import type { AccountType } from "./ledger"

export const HIGH_CONFIDENCE = 0.95
export const MEDIUM_CONFIDENCE = 0.7
/** A guess from the AI alone never counts as High. Only a pattern the person confirmed twice can. */
export const AI_MAX_CONFIDENCE = 0.89
/** How many times the same merchant and account must be approved before Klara is "sure". */
export const HISTORY_MIN_APPROVALS = 2
export const HISTORY_CONFIDENCE = 0.96

export type Tier = "high" | "medium" | "low"

export function tierFor(confidence: number): Tier {
  if (confidence >= HIGH_CONFIDENCE) return "high"
  if (confidence >= MEDIUM_CONFIDENCE) return "medium"
  return "low"
}

export const TIER_LABEL: Record<Tier, string> = { high: "High", medium: "Medium", low: "Low" }

/** "UBER *TRIP 8823 TORONTO" and "Uber Trip 1190" become the same key. */
export function normalizeMerchant(name: string | null | undefined): string {
  return (name || "")
    .toLowerCase()
    .replace(/[0-9]+/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 3)
    .join(" ")
}

/** Caps what the AI claims, and distrusts an account that points the wrong way. */
export function aiConfidence(claimed: number, moneyIn: boolean, type: AccountType): number {
  let c = Number.isFinite(claimed) ? Math.min(Math.max(claimed, 0), AI_MAX_CONFIDENCE) : 0
  const wrongWay = moneyIn ? type === "expense" || type === "cogs" : type === "income"
  if (wrongWay) c = Math.min(c, 0.6)
  return Math.round(c * 1000) / 1000
}

/** The account Klara has been told is right at least HISTORY_MIN_APPROVALS times for this merchant. */
export function historyAccount(counts: Record<string, number> | undefined): string | null {
  if (!counts) return null
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) return null
  const [top, topCount] = entries[0]
  const rest = entries.slice(1).reduce((s, [, n]) => s + n, 0)
  return topCount >= HISTORY_MIN_APPROVALS && topCount > rest ? top : null
}
