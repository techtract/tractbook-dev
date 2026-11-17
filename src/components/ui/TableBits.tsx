import type { ReactNode } from "react"

// Small pieces shared by the desktop list tables (estimates, invoices, OCR documents, customers).

export type Tone = "neutral" | "info" | "warn" | "danger" | "success"

const TONE_CLASS: Record<Tone, string> = {
  neutral: "bg-gray-100 text-gray-600",
  info: "bg-blue-50 text-blue-700",
  warn: "bg-[#fff3d1] text-[#8a5d00]",
  danger: "bg-[#fbe8e7] text-red-700",
  success: "bg-brand-success-soft text-brand-success-dark",
}

export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-semibold whitespace-nowrap ${TONE_CLASS[tone]}`}>
      {children}
    </span>
  )
}

/** Picks a pill colour from the state words used by lib/documentStatus. */
export function toneFor(state: string, text: string): Tone {
  if (state === "paid" || state === "accepted") return "success"
  if (state === "overdue" || state === "expired") return "danger"
  if (state === "expiring" || text.startsWith("Due")) return "warn"
  if (state === "sent") return "info"
  return "neutral"
}

/** Solid High / Medium / Low pill, as in the Figma designs. Score is 0 to 100. */
export function ScorePill({ score }: { score: number | null }) {
  if (score === null || score === undefined) return <span className="text-gray-400">-</span>
  const [label, bg] = score >= 90 ? ["High", "#52b846"] : score >= 70 ? ["Medium", "#e5a000"] : ["Low", "#bb433e"]
  return (
    <span className="inline-flex w-20 justify-center rounded-full py-0.5 text-[12px] font-semibold text-white" style={{ backgroundColor: bg }}>
      {label}
    </span>
  )
}

export const TABLE_WRAP = "hidden md:block rounded-xl border border-gray-200 bg-white overflow-hidden"
export const TH = "px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wide text-gray-600 bg-gray-50"
export const TD = "px-4 py-3.5 text-[14px] text-gray-900"
export const ROW = "border-t border-gray-200 cursor-pointer hover:bg-blue-50/60"

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  if (total <= pageSize) return null
  const from = page * pageSize + 1
  const to = Math.min(total, (page + 1) * pageSize)
  const last = Math.ceil(total / pageSize) - 1
  const btn = "px-3 py-1.5 rounded-full text-[13px] font-semibold disabled:text-gray-300"
  return (
    <div className="hidden md:flex items-center justify-center gap-4 py-4 text-[13px] text-gray-600">
      <button type="button" className={`${btn} text-brand-blue`} disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</button>
      <span className="font-semibold text-gray-900">{from}-{to} of {total}</span>
      <button type="button" className={`${btn} text-brand-blue`} disabled={page >= last} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  )
}

export function paginate<T>(rows: T[], page: number, pageSize: number): T[] {
  return rows.slice(page * pageSize, (page + 1) * pageSize)
}

export const PAGE_SIZE = 25
