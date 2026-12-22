import { useMemo, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { GROUPS, REPORTS, type ReportDef } from "./reports/catalog"

const FAV_KEY = "tb_report_favs_v2"
const DEFAULT_FAVS = ["balance-sheet", "income-statement", "trial-balance", "general-ledger"]

function loadFavs(): string[] {
  try {
    const raw = localStorage.getItem(FAV_KEY)
    if (raw) {
      const v = JSON.parse(raw)
      if (Array.isArray(v)) return v.filter((x) => typeof x === "string")
    }
  } catch {
    // fall through to the defaults
  }
  return DEFAULT_FAVS
}

function Star({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} aria-label={label} className="w-9 h-9 shrink-0 flex items-center justify-center rounded-full hover:bg-gray-100">
      <svg width="18" height="18" viewBox="0 0 24 24" fill={on ? "#d99a00" : "none"} stroke={on ? "#d99a00" : "#8f9bbd"} strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
      </svg>
    </button>
  )
}

function Row({ r, fav, onFav }: { r: ReportDef; fav: boolean; onFav: () => void }) {
  const body = (
    <span className="min-w-0 flex-1">
      <span className={`block text-[15px] font-semibold ${r.to ? "text-black" : "text-gray-500"}`}>{r.name}</span>
      <span className="block text-[13px] text-gray-500 mt-0.5">{r.desc}</span>
    </span>
  )
  return (
    <div className="flex items-center gap-2 py-3 border-t border-gray-100">
      {r.to ? <Link to={r.to} className="flex flex-1 min-w-0 items-center gap-3 hover:opacity-80">{body}</Link> : <div className="flex flex-1 min-w-0 items-center gap-3">{body}</div>}
      {r.tag && <span className="shrink-0 rounded-full bg-[#eef1fb] px-2.5 py-0.5 text-[12px] font-bold text-gray-600">{r.tag}</span>}
      {r.to ? <Star on={fav} onClick={onFav} label={fav ? `Remove ${r.name} from favourites` : `Add ${r.name} to favourites`} /> : <span className="w-9 shrink-0" />}
    </div>
  )
}

export default function Reports() {
  const navigate = useNavigate()
  const [q, setQ] = useState("")
  const [favs, setFavs] = useState<string[]>(loadFavs)

  function toggle(id: string) {
    setFavs((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
      try {
        localStorage.setItem(FAV_KEY, JSON.stringify(next))
      } catch {
        // storage can be blocked; the stars still work for this visit
      }
      return next
    })
  }

  const term = q.trim().toLowerCase()
  const shown = useMemo(
    () => REPORTS.filter((r) => !term || `${r.name} ${r.desc} ${r.group}`.toLowerCase().includes(term)),
    [term]
  )
  const favReports = REPORTS.filter((r) => r.to && favs.includes(r.id))

  return (
    <div className="tb-wide px-6 py-6 md:p-0">
      <div className="max-w-5xl">
        <button type="button" onClick={() => navigate("/accounting")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
          <div>
            <h1 className="text-[26px]">Reports</h1>
            <p className="text-[14px] text-gray-500">Pick a report to open it. Everything comes from posted entries, on the accrual basis.</p>
          </div>
          <input
            type="search"
            aria-label="Search reports"
            placeholder="Search reports"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-11 w-full md:w-80 rounded-full border border-gray-300 bg-white px-4 text-[14px]"
          />
        </div>

        {!term && (
          <section aria-label="Favourites" className="mb-7">
            <h2 className="mb-3 text-[12px] font-bold uppercase tracking-wide text-gray-500">Favourites</h2>
            {favReports.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-gray-300 bg-white px-5 py-4 text-[14px] text-gray-500">Star a report below to pin it here.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {favReports.map((r) => (
                  <Link key={r.id} to={r.to!} className="rounded-2xl border border-gray-200 bg-white p-4 hover:border-brand-blue">
                    <span className="block text-[16px] font-bold">{r.name}</span>
                    <span className="block text-[13px] text-gray-500 mt-1">{r.group}</span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        )}

        <section aria-label="All reports">
          <h2 className="mb-3 text-[12px] font-bold uppercase tracking-wide text-gray-500">All reports</h2>
          {shown.length === 0 && <div className="rounded-2xl border border-gray-200 bg-white py-10 px-6 text-center text-[14px] text-gray-500">No report matches that search.</div>}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            {GROUPS.map((g) => {
              const items = shown.filter((r) => r.group === g.name)
              if (items.length === 0) return null
              return (
                <div key={g.name} className="rounded-2xl border border-gray-200 bg-white px-6 pt-5 pb-2">
                  <h3 className="text-[18px] font-bold">{g.name}</h3>
                  <p className="text-[13px] text-gray-500 mb-2">{g.blurb}</p>
                  {items.map((r) => <Row key={r.id} r={r} fav={favs.includes(r.id)} onFav={() => toggle(r.id)} />)}
                </div>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
