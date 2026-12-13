import { NO_FILTER, isFiltered, type TxnFilter } from "../../lib/txnFilters"

const CONTROL = "h-10 rounded-lg border border-gray-300 bg-white px-3 text-[13px] text-gray-800"

/** Search, money in/out, date range and amount range for a list of transactions. */
export default function TxnFilterBar({ value, onChange }: { value: TxnFilter; onChange: (f: TxnFilter) => void }) {
  const set = (part: Partial<TxnFilter>) => onChange({ ...value, ...part })
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input type="search" value={value.q} onChange={(e) => set({ q: e.target.value })} placeholder="Search description or amount" aria-label="Search description or amount" className={`${CONTROL} min-w-[220px] flex-1`} />
      <select value={value.direction} onChange={(e) => set({ direction: e.target.value as TxnFilter["direction"] })} aria-label="Money in or out" className={CONTROL}>
        <option value="all">Money in and out</option>
        <option value="in">Money in only</option>
        <option value="out">Money out only</option>
      </select>
      <div className="flex items-center gap-2">
        <input type="date" value={value.from} onChange={(e) => set({ from: e.target.value })} aria-label="From date" className={CONTROL} />
        <span className="text-[12px] text-gray-500">to</span>
        <input type="date" value={value.to} onChange={(e) => set({ to: e.target.value })} aria-label="To date" className={CONTROL} />
      </div>
      <input value={value.min} onChange={(e) => set({ min: e.target.value })} inputMode="decimal" placeholder="Min $" aria-label="Minimum amount" className={`${CONTROL} w-24`} />
      <input value={value.max} onChange={(e) => set({ max: e.target.value })} inputMode="decimal" placeholder="Max $" aria-label="Maximum amount" className={`${CONTROL} w-24`} />
      <button type="button" onClick={() => onChange(NO_FILTER)} disabled={!isFiltered(value)} className="h-10 rounded-lg border border-brand-blue bg-white px-4 text-[13px] font-semibold text-brand-blue disabled:cursor-default disabled:border-gray-300 disabled:text-gray-400">
        Clear filters
      </button>
    </div>
  )
}
