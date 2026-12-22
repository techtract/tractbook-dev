import { useEffect, useState, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { Wordmark } from "./ui/Wordmark"
import TrialNotice from "./billing/TrialNotice"
import { useAccount } from "../hooks/useAccount"
import { isBlockedForAccountant } from "../lib/accountantAccess"
import { useCanSetUpPayments } from "../hooks/useCanSetUpPayments"

// The frame around every signed-in screen.
//  - Phones (under 768px): nothing is added. Each screen draws itself, with its own bottom nav.
//  - Desktop (768px and up): a top bar and a left menu, with the screen in the main area.
// All of the desktop-only parts use md: classes, so a phone never renders them visibly.
//
// The menu groups (Sales & Get paid, Accounting, OCR) work like an accordion: opening one closes the others.
// The group that holds the current page opens by itself when you arrive on it.
// On the Daybook (dashboard) the page starts right under the top bar, so its banner sits at the very top.

type IconName =
  | "daybook" | "business" | "customers" | "estimates" | "invoices" | "payments"
  | "overview" | "banking" | "transactions" | "accounts" | "journal" | "audit" | "ledger" | "reports"
  | "documents" | "categories" | "vendors" | "insights" | "agents" | "billing"

// Small outline icons (24x24 grid, 1.8 stroke). One path string per icon; "M" starts a new stroke.
const ICONS: Record<IconName, string> = {
  daybook: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20 M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z M9 7h7",
  business: "M3 7h18v13H3z M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
  customers: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75",
  estimates: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2 M9 3h6v4H9z M9 12h6 M9 16h4",
  invoices: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h8",
  payments: "M2 5h20v14H2z M2 10h20 M6 15h4",
  overview: "M3 3h8v8H3z M13 3h8v5h-8z M13 10h8v11h-8z M3 13h8v8H3z",
  banking: "M3 21h18 M5 21V10 M9 21V10 M15 21V10 M19 21V10 M2 10l10-7 10 7z",
  transactions: "M7 7h13 M16 3l4 4-4 4 M17 17H4 M8 13l-4 4 4 4",
  accounts: "M8 6h13 M8 12h13 M8 18h13 M3 6h.01 M3 12h.01 M3 18h.01",
  journal: "M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6z M6 2v20 M10 7h6 M10 11h6",
  audit: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z M9 12l2 2 4-4",
  ledger: "M3 3h18v18H3z M3 9h18 M3 15h18 M9 3v18",
  reports: "M4 20V10 M10 20V4 M16 20v-7 M22 20H2",
  documents: "M3 7V5a2 2 0 0 1 2-2h2 M17 3h2a2 2 0 0 1 2 2v2 M21 17v2a2 2 0 0 1-2 2h-2 M7 21H5a2 2 0 0 1-2-2v-2 M7 12h10",
  categories: "M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z M7 7h.01",
  vendors: "M3 9l1-5h16l1 5 M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0 M5 12v8h14v-8",
  insights: "M9 18h6 M10 22h4 M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2V18h6v-1.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2z",
  agents: "M12 8V4H8 M4 8h16v12H4z M2 14h2 M20 14h2 M9 13v2 M15 13v2",
  billing: "M3 7h16a2 2 0 0 1 2 2v10H5a2 2 0 0 1-2-2z M3 7V5a2 2 0 0 1 2-2h12 M16 14h.01",
}

function NavIcon({ name }: { name: IconName }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden>
      {ICONS[name].split(" M").map((d, i) => <path key={i} d={i === 0 ? d : "M" + d} />)}
    </svg>
  )
}

interface NavItem {
  label: string
  path: string
  /** Highlight only on this exact path (not on child paths such as /banking/transactions). */
  exact?: boolean
  /** Own matching rule, for pages that live under a shared path (the OCR screens). */
  match?: (pathname: string) => boolean
  soon?: boolean
  isNew?: boolean
  icon?: IconName
}

interface NavGroup {
  label: string
  items: NavItem[]
}

const OCR_OTHER_TABS = ["categories", "vendors", "insights"]

const TOP_ITEMS: NavItem[] = [{ label: "Daybook", path: "/dashboard", exact: true, icon: "daybook" }]

const GROUPS: NavGroup[] = [
  {
    label: "Sales & Get paid",
    items: [
      { label: "Business", icon: "business", path: "/business" },
      { label: "Customers", icon: "customers", path: "/customers" },
      { label: "Estimates", icon: "estimates", path: "/estimates" },
      { label: "Invoices", icon: "invoices", path: "/invoices" },
      { label: "Payments", icon: "payments", path: "/payments" },
    ],
  },
  {
    label: "Accounting",
    items: [
      { label: "Overview", icon: "overview", path: "/accounting", exact: true },
      { label: "Banking", icon: "banking", path: "/banking", exact: true },
      { label: "Transactions", icon: "transactions", path: "/banking/transactions" },
      { label: "Chart of accounts", icon: "accounts", path: "/accounting/chart-of-accounts" },
      { label: "Journal entries", icon: "journal", path: "/accounting/journal-entries" },
    { label: "Audit log", icon: "audit", path: "/accounting/audit-log" },
      { label: "General ledger", icon: "ledger", path: "/accounting/general-ledger" },
      { label: "Reports", icon: "reports", path: "/accounting/reports" },
    ],
  },
  {
    label: "OCR",
    items: [
      {
        label: "Documents",
        icon: "documents",
        path: "/ocr",
        match: (p) => p === "/ocr" || (p.startsWith("/ocr/") && !OCR_OTHER_TABS.some((t) => p === `/ocr/${t}`)),
      },
      { label: "Categories", icon: "categories", path: "/ocr/categories" },
      { label: "Vendors", icon: "vendors", path: "/ocr/vendors" },
      { label: "Insights", icon: "insights", path: "/ocr/insights" },
    ],
  },
]

const BOTTOM_ITEMS: NavItem[] = [
  { label: "Agents", path: "/agents", isNew: true, icon: "agents" },
  { label: "Plan & billing", path: "/billing", icon: "billing" },
]

function isActive(item: NavItem, pathname: string) {
  if (item.match) return item.match(pathname)
  if (pathname === item.path) return true
  if (item.exact) return false
  return pathname.startsWith(item.path + "/")
}

function groupHasActive(group: NavGroup, pathname: string) {
  return group.items.some((i) => isActive(i, pathname))
}

const STORAGE_KEY = "tb.nav.openGroup"

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

function writeStored(value: string) {
  try {
    localStorage.setItem(STORAGE_KEY, value)
  } catch {
    // private window or blocked storage: the menu still works, it just forgets
  }
}

function NavButton({ item, pathname, indent, onGo }: { item: NavItem; pathname: string; indent?: boolean; onGo: (path: string) => void }) {
  const active = isActive(item, pathname)
  return (
    <button
      type="button"
      onClick={() => onGo(item.path)}
      aria-current={active ? "page" : undefined}
      className={`w-full text-left flex items-center justify-between rounded-lg h-10 text-[14px] pr-3 ${
        indent ? "pl-5" : "pl-3"
      } ${
        active
          ? "bg-white/15 text-white font-semibold shadow-[inset_3px_0_0_#4fb33f]"
          : "text-white/85 hover:bg-white/10 hover:text-white"
      }`}
    >
      <span className="flex items-center gap-3 min-w-0">
        {item.icon && <NavIcon name={item.icon} />}
        <span className="truncate">{item.label}</span>
      </span>
      {item.soon && <span className="text-[10px] font-semibold text-white/85 bg-white/15 rounded-full px-2 py-0.5">Soon</span>}
      {item.isNew && <span className="text-[10px] font-bold text-white bg-brand-success rounded-full px-2 py-0.5">New</span>}
    </button>
  )
}

export default function AppFrame({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const acct = useAccount()
  const onDaybook = pathname === "/dashboard"
  const showPaymentsPromo = useCanSetUpPayments(acct.businessId, acct.role)

  // Only one group is open at a time. Arriving on a page opens its group; otherwise the last one you opened.
  const [openGroup, setOpenGroup] = useState<string>(() => {
    const here = GROUPS.find((g) => groupHasActive(g, pathname))
    if (here) return here.label
    const stored = readStored()
    return GROUPS.some((g) => g.label === stored) ? (stored as string) : ""
  })

  useEffect(() => {
    const g = GROUPS.find((x) => groupHasActive(x, pathname))
    if (g) {
      setOpenGroup(g.label)
      writeStored(g.label)
    }
  }, [pathname])

  function toggle(label: string) {
    const next = openGroup === label ? "" : label
    setOpenGroup(next)
    writeStored(next)
  }

  const go = (path: string) => navigate(path)
  // An accountant only sees the places they can open
  const allowed = (i: NavItem) => acct.role !== "accountant" || !isBlockedForAccountant(i.path)

  return (
    <div className="app-frame md:h-screen md:w-full md:flex md:flex-col">
      <header className="hidden md:flex h-16 shrink-0 bg-white items-center justify-between px-6">
        <button type="button" onClick={() => navigate("/dashboard")} aria-label="Tractbook home">
          <Wordmark />
        </button>
        {!onDaybook && (
        <button
          type="button"
          onClick={() => navigate("/account", { state: { from: pathname } })}
          className="flex items-center gap-3 rounded-full bg-[#eef1f8] pl-4 pr-1 h-10"
          aria-label="Account"
        >
          <span className="text-[14px] font-medium max-w-[220px] truncate">{acct.businessName || "Account"}</span>
          <span className="w-8 h-8 rounded-full bg-brand-blue text-white text-[12px] font-semibold flex items-center justify-center">
            {acct.initials || "T"}
          </span>
        </button>
        )}
      </header>
      {/* Tractbook signature line: night blue, brand blue, brand green */}
      <div aria-hidden className="hidden md:block h-[3px] shrink-0 bg-[linear-gradient(90deg,#000a3a_0%,#0d44da_55%,#4fb33f_100%)]" />

      <div className="md:flex-1 md:flex md:min-h-0">
        <nav aria-label="Sidebar" className="tb-sidebar hidden md:flex w-60 shrink-0 flex-col gap-1 p-3 overflow-y-auto">
          {TOP_ITEMS.map((i) => <NavButton key={i.path} item={i} pathname={pathname} onGo={go} />)}

          {GROUPS.map((g) => {
            const isOpen = openGroup === g.label
            const id = `nav-group-${g.label.replace(/\W+/g, "-").toLowerCase()}`
            return (
              <div key={g.label} className="mt-2">
                <button
                  type="button"
                  onClick={() => toggle(g.label)}
                  aria-expanded={isOpen}
                  aria-controls={id}
                  className="w-full flex items-center justify-between px-3 h-9 rounded-lg text-[11px] font-semibold tracking-wide uppercase text-white/65 hover:text-white hover:bg-white/10"
                >
                  <span>{g.label}</span>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={`transition-transform ${isOpen ? "rotate-180" : ""}`}
                    aria-hidden
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
                {isOpen && (
                  <div id={id} className="mt-0.5 flex flex-col gap-0.5">
                    {g.items.filter(allowed).map((i) => <NavButton key={i.path} item={i} pathname={pathname} indent onGo={go} />)}
                  </div>
                )}
              </div>
            )
          })}

          <div className="mt-3 border-t border-white/15 pt-3 flex flex-col gap-0.5">
            {BOTTOM_ITEMS.filter(allowed).map((i) => <NavButton key={i.path} item={i} pathname={pathname} onGo={go} />)}
          </div>

          {showPaymentsPromo && pathname !== "/payments" && (
            <div className="mt-auto pt-4">
              <div className="rounded-xl bg-white/10 border border-white/15 p-3">
                <p className="text-[12px] text-white/85 leading-snug">Accept credit cards and bank payments</p>
                <button
                  type="button"
                  onClick={() => navigate("/payments")}
                  className="mt-2 text-[13px] font-semibold text-white underline decoration-[#4fb33f] decoration-2 underline-offset-4"
                >
                  Set up now
                </button>
              </div>
            </div>
          )}
        </nav>

        <main className={`app-main md:flex-1 md:min-w-0 md:overflow-y-auto ${onDaybook ? "md:p-0" : "md:p-8"}`}>
          {onDaybook ? (
            <div className="md:px-8 md:pt-4 empty:hidden">
              <TrialNotice />
            </div>
          ) : (
            <TrialNotice />
          )}
          {children}
        </main>
      </div>
    </div>
  )
}
