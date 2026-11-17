import { type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { Wordmark } from "../ui/Wordmark"
import { useAccount } from "../../hooks/useAccount"

// Desktop layout for the accounting screens: top bar, left menu, wide content area.
// Typography is Segoe UI here only; the rest of the app keeps its own fonts for now.
const DESKTOP_FONT = '"Segoe UI", "Segoe UI Variable", system-ui, -apple-system, Roboto, sans-serif'

interface NavItem {
  label: string
  path: string
  soon?: boolean
}

interface NavGroup {
  label: string
  items: NavItem[]
}

const TOP_ITEMS: NavItem[] = [{ label: "Dashboard", path: "/dashboard" }]

const GROUPS: NavGroup[] = [
  {
    label: "Sales & Get paid",
    items: [
      { label: "Estimates", path: "/estimates" },
      { label: "Invoices", path: "/invoices" },
    ],
  },
  {
    label: "Accounting",
    items: [
      { label: "Overview", path: "/accounting" },
      { label: "Banking", path: "/banking" },
      { label: "Transactions", path: "/banking/transactions" },
      { label: "Chart of accounts", path: "/coming-soon/chart-of-accounts", soon: true },
      { label: "Journal entries", path: "/coming-soon/journal-entries", soon: true },
      { label: "General ledger", path: "/coming-soon/general-ledger", soon: true },
      { label: "Reports", path: "/coming-soon/reports", soon: true },
    ],
  },
]

const BOTTOM_ITEMS: NavItem[] = [
  { label: "OCR", path: "/ocr" },
  { label: "Payments", path: "/coming-soon/payments", soon: true },
]

export default function DesktopShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const acct = useAccount()

  function Item({ item, indent }: { item: NavItem; indent?: boolean }) {
    const active = pathname === item.path
    return (
      <button
        type="button"
        onClick={() => navigate(item.path)}
        aria-current={active ? "page" : undefined}
        className={`w-full text-left flex items-center justify-between rounded-lg px-3 h-10 text-[14px] ${
          indent ? "pl-6" : ""
        } ${active ? "bg-brand-blue/10 text-brand-blue font-semibold" : "text-[#1f2937] hover:bg-gray-100"}`}
      >
        <span>{item.label}</span>
        {item.soon && <span className="text-[10px] font-semibold text-[#5B6472] bg-[#ECEEF1] rounded-full px-2 py-0.5">Soon</span>}
      </button>
    )
  }

  return (
    <div className="desktop-shell h-screen w-full flex flex-col bg-[#f5f7fb]" style={{ fontFamily: DESKTOP_FONT }}>
      <style>{`.desktop-shell h1,.desktop-shell h2,.desktop-shell h3{font-family:inherit;font-weight:600;letter-spacing:0}`}</style>

      <header className="h-16 shrink-0 bg-white border-b border-[#e5e7eb] flex items-center justify-between px-6">
        <button type="button" onClick={() => navigate("/dashboard")} aria-label="Tractbook home">
          <Wordmark />
        </button>
        <button
          type="button"
          onClick={() => navigate("/account")}
          className="flex items-center gap-3 rounded-full bg-[#eef1f8] pl-4 pr-1 h-10"
          aria-label="Account"
        >
          <span className="text-[14px] font-medium max-w-[220px] truncate">{acct.businessName || "Account"}</span>
          <span className="w-8 h-8 rounded-full bg-brand-blue text-white text-[12px] font-semibold flex items-center justify-center">
            {acct.initials || "T"}
          </span>
        </button>
      </header>

      <div className="flex-1 flex min-h-0">
        <nav aria-label="Main" className="hidden md:flex w-60 shrink-0 bg-white border-r border-[#e5e7eb] flex-col gap-1 p-3 overflow-y-auto">
          {TOP_ITEMS.map((i) => <Item key={i.path} item={i} />)}
          {GROUPS.map((g) => (
            <div key={g.label} className="mt-3">
              <div className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-[#6b7280] uppercase">{g.label}</div>
              {g.items.map((i) => <Item key={i.path} item={i} indent />)}
            </div>
          ))}
          <div className="mt-3 border-t border-[#e5e7eb] pt-3">
            {BOTTOM_ITEMS.map((i) => <Item key={i.path} item={i} />)}
          </div>
        </nav>

        <main className="flex-1 min-w-0 overflow-y-auto p-6 md:p-8">{children}</main>
      </div>
    </div>
  )
}
