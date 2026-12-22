import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import { formatMoney } from "../../../lib/ledger"

export const inputCls = "h-11 rounded-xl border border-gray-300 bg-white px-3 text-[14px]"

export const money = (cents: number) => (cents === 0 ? "-" : formatMoney(cents))

export function YearPicker({ year, onChange }: { year: number; onChange: (y: number) => void }) {
  const now = new Date().getFullYear()
  const years = Array.from({ length: 6 }, (_, i) => now - i)
  if (!years.includes(year)) years.push(year)
  return (
    <label className="flex items-center gap-2 text-[13px] text-gray-500">
      Year ended December 31
      <select aria-label="Year" className={inputCls} value={year} onChange={(e) => onChange(Number(e.target.value))}>
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
    </label>
  )
}

export function ReportShell({ title, blurb, controls, onExport, canExport, children }: {
  title: string
  blurb: string
  controls?: ReactNode
  onExport?: () => void
  canExport?: boolean
  children: ReactNode
}) {
  return (
    <div className="tb-wide px-6 py-6 md:p-0">
      <div className="max-w-5xl">
        <Link to="/accounting/reports" className="inline-block mb-3 text-[14px] font-semibold text-brand-blue">‹ All reports</Link>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div>
            <h1 className="text-[26px]">{title}</h1>
            <p className="text-[14px] text-gray-500">{blurb}</p>
          </div>
          {onExport && (
            <button type="button" onClick={onExport} disabled={!canExport} className="h-11 px-5 rounded-full border border-gray-300 bg-white text-[14px] font-semibold disabled:opacity-40">Export CSV</button>
          )}
        </div>
        {controls && <div className="flex flex-wrap items-center gap-3 mb-5">{controls}</div>}
        {children}
      </div>
    </div>
  )
}

/** Shows the loading, error or empty message, or the report itself. */
export function ReportState({ loading, error, empty, children }: { loading: boolean; error: string | null; empty: boolean; children: ReactNode }) {
  if (error) return <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>
  if (loading) return <p className="text-sm text-gray-500">Loading...</p>
  if (empty) {
    return (
      <div className="rounded-2xl border border-gray-200 bg-white py-16 px-6 text-center">
        <h2 className="text-xl mb-2">Nothing to report yet</h2>
        <p className="text-gray-500 text-sm max-w-md mx-auto">Post a journal entry and your reports will fill in.</p>
      </div>
    )
  }
  return <>{children}</>
}

/** The white statement page: company, title and period on top, a note at the foot. */
export function Paper({ company, title, period, children }: { company: string; title: string; period: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white px-4 py-8 md:px-10 overflow-x-auto">
      <div className="min-w-[460px]">
        <div className="text-center pb-5 mb-2 border-b-2 border-black">
          <div className="text-[14px] text-gray-500">{company}</div>
          <h2 className="text-[24px] md:text-[28px]">{title}</h2>
          <div className="text-[14px] text-gray-500">{period}</div>
        </div>
        {children}
        <p className="mt-8 pt-4 border-t border-gray-200 text-center text-[12px] text-gray-500">Unaudited. Prepared from posted journal entries on the accrual basis.</p>
      </div>
    </div>
  )
}

const GRID = "grid grid-cols-[minmax(0,1fr)_110px_110px] md:grid-cols-[minmax(0,1fr)_140px_140px] gap-x-3"

export function ColHeads({ a, b }: { a: string; b: string }) {
  return (
    <div className={`${GRID} py-2 text-[12px] font-semibold uppercase tracking-wide text-gray-500 border-b border-gray-200`}>
      <span>Account</span><span className="text-right">{a}</span><span className="text-right">{b}</span>
    </div>
  )
}

export function Head({ label }: { label: string }) {
  return <div className="pt-5 pb-1.5 text-[12px] font-bold uppercase tracking-wide text-brand-blue">{label}</div>
}

export function Line({ label, a, b }: { label: string; a: number; b: number }) {
  return (
    <div className={`${GRID} py-2 pl-3 text-[14px] border-b border-gray-100`}>
      <span>{label}</span>
      <span className="text-right tabular-nums">{money(a)}</span>
      <span className="text-right tabular-nums text-gray-500">{money(b)}</span>
    </div>
  )
}

export function Empty({ text }: { text: string }) {
  return <div className="py-2 pl-3 text-[13px] text-gray-400">{text}</div>
}

export function Sub({ label, a, b }: { label: string; a: number; b: number }) {
  return (
    <div className={`${GRID} mt-1.5 py-2.5 pl-3 rounded-lg bg-[#f8f9ff] text-[14px] font-bold`}>
      <span>{label}</span>
      <span className="text-right tabular-nums">{formatMoney(a)}</span>
      <span className="text-right tabular-nums text-gray-500">{formatMoney(b)}</span>
    </div>
  )
}

export function Total({ label, a, b }: { label: string; a: number; b: number }) {
  return (
    <div className={`${GRID} mt-4 py-3 pl-3 text-[16px] font-bold border-t-2 border-b-4 border-double border-black`}>
      <span>{label}</span>
      <span className="text-right tabular-nums">{formatMoney(a)}</span>
      <span className="text-right tabular-nums">{formatMoney(b)}</span>
    </div>
  )
}
