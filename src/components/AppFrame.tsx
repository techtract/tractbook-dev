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
// The menu groups (Sales & Get paid, Accounting, OCR) open and close when you click their name.
// The group that holds the current page opens by itself when you arrive on it.

interface NavItem {
  label: string
  path: string
  /** Highlight only on this exact path (not on child paths such as /banking/transactions). */
  exact?: boolean
  /** Own matching rule, for pages that live under a shared path (the OCR screens). */
  match?: (pathname: string) => boolean
  soon?: boolean
  isNew?: boolean
}

interface NavGroup {
  label: string
  items: NavItem[]
}

const OCR_OTHER_TABS = ["categories", "vendors", "insights"]

const TOP_ITEMS: NavItem[] = [{ label: "Dashboard", path: "/dashboard", exact: true }]

const GROUPS: NavGroup[] = [
  {
    label: "Sales & Get paid",
    items: [
      { label: "Business", path: "/business" },
      { label: "Customers", path: "/customers" },
      { label: "Estimates", path: "/estimates" },
      { label: "Invoices", path: "/invoices" },
      { label: "Payments", path: "/payments" },
    ],
  },
  {
    label: "Accounting",
    items: [
      { label: "Overview", path: "/accounting", exact: true },
      { label: "Banking", path: "/banking", exact: true },
      { label: "Transactions", path: "/banking/transactions" },
      { label: "Chart of accounts", path: "/accounting/chart-of-accounts" },
      { label: "Journal entries", path: "/accounting/journal-entries" },
    { label: "Audit log", path: "/accounting/audit-log" },
      { label: "General ledger", path: "/accounting/general-ledger" },
      { label: "Reports", path: "/accounting/reports" },
    ],
  },
  {
    label: "OCR",
    items: [
      {
        label: "Documents",
        path: "/ocr",
        match: (p) => p === "/ocr" || (p.startsWith("/ocr/") && !OCR_OTHER_TABS.some((t) => p === `/ocr/${t}`)),
      },
      { label: "Categories", path: "/ocr/categories" },
      { label: "Vendors", path: "/ocr/vendors" },
      { label: "Insights", path: "/ocr/insights" },
    ],
  },
]

const BOTTOM_ITEMS: NavItem[] = [
  { label: "Agents", path: "/agents", isNew: true },
  { label: "Plan & billing", path: "/billing" },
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

const STORAGE_KEY = "tb.nav.open"

function readStored(): Record<string, boolean> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : null
  } catch {
    return null
  }
}

function writeStored(value: Record<string, boolean>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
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
        indent ? "pl-6" : "pl-3"
      } ${
        active
          ? "bg-white/15 text-white font-semibold shadow-[inset_3px_0_0_#4fb33f]"
          : "text-white/85 hover:bg-white/10 hover:text-white"
      }`}
    >
      <span>{item.label}</span>
      {item.soon && <span className="text-[10px] font-semibold text-white/85 bg-white/15 rounded-full px-2 py-0.5">Soon</span>}
      {item.isNew && <span className="text-[10px] font-bold text-white bg-brand-success rounded-full px-2 py-0.5">New</span>}
    </button>
  )
}

export default function AppFrame({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const acct = useAccount()
  const showPaymentsPromo = useCanSetUpPayments(acct.businessId, acct.role)

  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const stored = readStored() || {}
    const next: Record<string, boolean> = {}
    for (const g of GROUPS) next[g.label] = g.label in stored ? !!stored[g.label] : groupHasActive(g, pathname)
    return next
  })

  // Arriving on a page inside a closed group opens that group.
  useEffect(() => {
    const g = GROUPS.find((x) => groupHasActive(x, pathname))
    if (g) {
      setOpen((prev) => {
        if (prev[g.label]) return prev
        const next = { ...prev, [g.label]: true }
        writeStored(next)
        return next
      })
    }
  }, [pathname])

  function toggle(label: string) {
    setOpen((prev) => {
      const next = { ...prev, [label]: !prev[label] }
      writeStored(next)
      return next
    })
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
      </header>
      {/* Tractbook signature line: night blue, brand blue, brand green */}
      <div aria-hidden className="hidden md:block h-[3px] shrink-0 bg-[linear-gradient(90deg,#000a3a_0%,#0d44da_55%,#4fb33f_100%)]" />

      <div className="md:flex-1 md:flex md:min-h-0">
        <nav aria-label="Sidebar" className="tb-sidebar hidden md:flex w-60 shrink-0 flex-col gap-1 p-3 overflow-y-auto">
          {TOP_ITEMS.map((i) => <NavButton key={i.path} item={i} pathname={pathname} onGo={go} />)}

          {GROUPS.map((g) => {
            const isOpen = !!open[g.label]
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

        <main className="app-main md:flex-1 md:min-w-0 md:overflow-y-auto md:p-8">
          <TrialNotice />
          {children}
        </main>
      </div>
    </div>
  )
}
