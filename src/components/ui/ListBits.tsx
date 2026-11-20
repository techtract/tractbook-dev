import type { ReactNode } from "react"

/** A clickable summary card: label, amount, count and a progress bar showing its share of the total. */
export function StatCard({
  label,
  amount,
  count,
  share,
  color,
  active,
  onClick,
}: {
  label: string
  amount: number
  count: number
  share: number // 0 to 1
  color: string
  active: boolean
  onClick: () => void
}) {
  const pct = Math.max(0, Math.min(100, Math.round(share * 100)))
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 w-32 text-left border border-gray-200 border-t-4 rounded-xl p-3 bg-white transition md:w-auto md:p-4 ${
        active ? "ring-2 ring-blue-600" : "hover:shadow-sm"
      }`}
      style={{ borderTopColor: color }}
    >
      <p className="text-[10px] font-semibold text-gray-500 uppercase mb-1 md:text-[12px]">{label}</p>
      <p className="text-sm font-bold md:text-[22px]">
        ${amount.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </p>
      <p className="text-[10px] text-gray-500 mt-0.5 md:text-[12px]">
        {count} {count === 1 ? "item" : "items"} &middot; {pct}%
      </p>
      <div className="h-1.5 rounded-full bg-gray-100 mt-2 overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
      </div>
    </button>
  )
}

/** A wide progress bar with a caption, for the overall picture (win rate, collected so far). */
export function ProgressStrip({
  title,
  caption,
  share,
  color,
}: {
  title: string
  caption: string
  share: number
  color: string
}) {
  const pct = Math.max(0, Math.min(100, Math.round(share * 100)))
  return (
    <div className="border border-gray-200 rounded-xl bg-white px-4 py-3 mb-4">
      <div className="flex items-baseline justify-between mb-1.5">
        <span className="text-xs font-bold text-gray-900 md:text-[13px]">{title}</span>
        <span className="text-xs font-bold md:text-[13px]" style={{ color }}>{pct}%</span>
      </div>
      <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
      </div>
      <p className="text-[11px] text-gray-500 mt-1.5 md:text-[12px]">{caption}</p>
    </div>
  )
}

export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
}) {
  return (
    <div className="relative flex-1 min-w-[180px]">
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full border border-gray-300 rounded-lg pl-3 pr-3 py-2 text-sm bg-white"
      />
    </div>
  )
}

export function ToolbarButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="shrink-0 border border-gray-300 rounded-lg px-3 py-2 text-xs font-semibold text-gray-700 bg-white disabled:opacity-40"
    >
      {children}
    </button>
  )
}
