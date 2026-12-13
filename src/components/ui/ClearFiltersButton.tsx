/** Always on screen, switched off until there is something to clear. */
export default function ClearFiltersButton({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={!active} className="h-10 rounded-lg border border-brand-blue bg-white px-4 text-[13px] font-semibold text-brand-blue disabled:cursor-default disabled:border-gray-300 disabled:text-gray-400">
      Clear filters
    </button>
  )
}
