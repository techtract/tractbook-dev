import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useNavigate } from "react-router-dom"
import { useAccount } from "../../hooks/useAccount"
import { isBlockedForAccountant } from "../../lib/accountantAccess"
import { formatMoney } from "../../lib/ledger"
import { percentChange, shortDate, statusLine, type Daybook as DaybookModel } from "../../lib/daybook"
import { supabase } from "../../lib/supabase"
import { useDaybookData } from "./useDaybookData"

// Where the banner and cards send people. Change a path here and every link follows.
const PATHS = {
  newInvoice: "/invoices/new",
  scan: "/ocr/scan",
  review: "/banking/transactions",
  banking: "/banking",
  invoices: "/invoices",
  bills: "/ocr",
  journal: "/accounting/journal-entries",
  reports: "/accounting/reports",
  manageAccess: "/account",
  business: "/business",
}

const JUMP_PAGES: { label: string; path: string }[] = [
  { label: "Invoices", path: "/invoices" },
  { label: "Estimates", path: "/estimates" },
  { label: "Customers", path: "/customers" },
  { label: "Payments", path: "/payments" },
  { label: "Banking", path: "/banking" },
  { label: "Transactions", path: "/banking/transactions" },
  { label: "Chart of accounts", path: "/accounting/chart-of-accounts" },
  { label: "Journal entries", path: "/accounting/journal-entries" },
  { label: "General ledger", path: "/accounting/general-ledger" },
  { label: "Audit log", path: "/accounting/audit-log" },
  { label: "Reports", path: "/accounting/reports" },
  { label: "Documents and receipts", path: "/ocr" },
  { label: "Plan and billing", path: "/billing" },
  { label: "Agents", path: "/agents" },
]

const COLORS = { blue: "#0d44da", green: "#4fb33f", greenDark: "#2e7053", orange: "#c2610c", grey: "#c9cfe0", ink: "#0f1222", muted: "#5b6275" }
const SPLIT = [COLORS.blue, COLORS.green, COLORS.orange, "#8da3f6", COLORS.grey]
const COUNTRIES: Record<string, string> = { CA: "Canada", US: "United States", IN: "India", GB: "United Kingdom", AU: "Australia" }

// Slow, quiet motion. It all switches off for people who ask their device for less movement.
const CSS = `
@keyframes db-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes db-grow{from{transform:scaleY(0)}}
@keyframes db-seg{from{transform:scaleX(0)}}
@keyframes db-reveal{from{clip-path:inset(0 100% 0 0)}}
@keyframes db-draw{from{stroke-dasharray:0 100}}
@keyframes db-drift{0%,100%{transform:translateX(0)}50%{transform:translateX(-1.5%)}}
@keyframes db-breathe{0%,100%{opacity:.35;transform:scale(.85)}50%{opacity:1;transform:scale(1.1)}}
.db-rise{animation:db-rise 1s cubic-bezier(.2,.7,.2,1) both;animation-delay:var(--d,0s)}
.db-grow{transform-origin:bottom;animation:db-grow 1.8s cubic-bezier(.2,.7,.2,1) both;animation-delay:var(--d,0s)}
.db-seg{transform-origin:left;animation:db-seg 1.8s cubic-bezier(.2,.7,.2,1) both;animation-delay:var(--d,.4s)}
.db-reveal{animation:db-reveal 2.4s ease both;animation-delay:var(--d,.3s)}
.db-draw{animation:db-draw 2.6s cubic-bezier(.2,.7,.2,1) both;animation-delay:var(--d,.3s)}
.db-wave{animation:db-drift 16s ease-in-out infinite}
.db-dot{animation:db-breathe 3.8s ease-in-out infinite}
.db-card{transition:box-shadow .4s ease}
.db-card:hover{box-shadow:0 10px 30px rgba(7,20,51,.08)}
@media (prefers-reduced-motion:reduce){.db-rise,.db-grow,.db-seg,.db-reveal,.db-draw,.db-wave,.db-dot{animation:none!important}.db-card{transition:none}}
`

const delay = (n: number) => ({ "--d": `${(n * 0.12).toFixed(2)}s` }) as React.CSSProperties

function Card({ children, className = "", d = 1, label }: { children: ReactNode; className?: string; d?: number; label: string }) {
  return (
    <section aria-label={label} style={delay(d)} className={`db-rise db-card bg-white border border-[#e2e8f7] rounded-2xl p-5 md:p-6 ${className}`}>
      {children}
    </section>
  )
}

function Title({ children, sub }: { children: ReactNode; sub?: string }) {
  return (
    <div className="mb-3">
      <h2 className="text-[19px] leading-tight text-[#0f1222]">{children}</h2>
      {sub && <p className="text-[13px] mt-0.5" style={{ color: COLORS.muted }}>{sub}</p>}
    </div>
  )
}

function Empty({ children, action }: { children: ReactNode; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="rounded-xl border border-dashed border-[#d5dcf0] bg-[#fafbff] px-4 py-5 text-[14px]" style={{ color: COLORS.muted }}>
      <p>{children}</p>
      {action && (
        <button type="button" onClick={action.onClick} className="mt-3 text-[14px] font-semibold text-brand-blue underline underline-offset-4">
          {action.label}
        </button>
      )}
    </div>
  )
}

/** Share of a total as a percentage, safe when the total is zero. */
const pct = (n: number, total: number) => (total > 0 ? (n / total) * 100 : 0)

function Sparkline({ values, color, d }: { values: number[]; color: string; d: number }) {
  const w = 160
  const h = 56
  const max = Math.max(...values, 0)
  const min = Math.min(...values, 0)
  const span = max - min || 1
  const pts = values.map((v, i) => [(i / Math.max(values.length - 1, 1)) * w, h - 4 - ((v - min) / span) * (h - 8)] as const)
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ")
  const area = `${line} L${w} ${h} L0 ${h} Z`
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-14 db-reveal" style={delay(d)} preserveAspectRatio="none" role="img" aria-label="Last six months">
      <path d={area} fill={color} opacity="0.12" />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Cuts 0..100 into segments with a hair of space between them. */
function segments(values: number[]) {
  const total = values.reduce((s, v) => s + v, 0)
  let start = 0
  return values.map((v) => {
    const share = total > 0 ? (v / total) * 100 : 0
    const seg = { start, len: Math.max(share - (share > 2 ? 0.8 : 0), 0) }
    start += share
    return seg
  })
}

function Donut({ values, colors, center, sub }: { values: number[]; colors: string[]; center: string; sub: string }) {
  const segs = segments(values)
  return (
    <div className="relative w-40 h-40 shrink-0">
      <svg viewBox="0 0 42 42" className="w-full h-full" role="img" aria-label="Spending split">
        <circle cx="21" cy="21" r="15.9155" fill="none" stroke="#eef1fb" strokeWidth="5" />
        {segs.map((s, i) => (
          <circle
            key={i}
            className="db-draw"
            style={delay(3 + i)}
            cx="21"
            cy="21"
            r="15.9155"
            fill="none"
            stroke={colors[i]}
            strokeWidth="5"
            strokeDasharray={`${s.len} ${100 - s.len}`}
            strokeDashoffset={25 - s.start}
          />
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[20px] font-bold text-[#0f1222]">{center}</span>
        <span className="text-[12px]" style={{ color: COLORS.muted }}>{sub}</span>
      </div>
    </div>
  )
}

function Gauge({ values, colors, total }: { values: number[]; colors: string[]; total: number }) {
  const segs = segments(values)
  return (
    <div className="relative mx-auto w-full max-w-[240px]">
      <svg viewBox="0 0 200 110" className="w-full" role="img" aria-label="Invoices by status">
        <path d="M 20 100 A 80 80 0 0 1 180 100" pathLength={100} fill="none" stroke="#eef1fb" strokeWidth="16" />
        {segs.map((s, i) => (
          <path
            key={i}
            className="db-draw"
            style={delay(4 + i)}
            d="M 20 100 A 80 80 0 0 1 180 100"
            pathLength={100}
            fill="none"
            stroke={colors[i]}
            strokeWidth="16"
            strokeDasharray={`${s.len} ${100 - s.len}`}
            strokeDashoffset={-s.start}
          />
        ))}
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <div className="text-[30px] font-bold leading-none text-[#0f1222]">{total}</div>
        <div className="text-[12px]" style={{ color: COLORS.muted }}>invoices</div>
      </div>
    </div>
  )
}

function Arrow({ color, down }: { color: string; down?: boolean }) {
  return (
    <span className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: color }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {down ? <path d="M7 7l10 10M17 8v9H8" /> : <path d="M17 7L7 17M8 8h9v9" />}
      </svg>
    </span>
  )
}

function QuickJump({ role }: { role: string }) {
  const navigate = useNavigate()
  const [q, setQ] = useState("")
  const [open, setOpen] = useState(false)
  const pages = useMemo(() => JUMP_PAGES.filter((p) => role !== "accountant" || !isBlockedForAccountant(p.path)), [role])
  const hits = q.trim() ? pages.filter((p) => p.label.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6) : pages.slice(0, 6)
  const go = (path: string) => {
    setOpen(false)
    setQ("")
    navigate(path)
  }
  return (
    <div className="relative">
      <label className="flex items-center gap-2.5 rounded-2xl bg-white/12 px-4 h-11 text-[14px] text-[#dfe4f2] focus-within:bg-white/20">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <input
          type="search"
          aria-label="Jump to a page"
          placeholder="Jump to a page, like Invoices or Reports"
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hits[0]) go(hits[0].path)
            if (e.key === "Escape") setOpen(false)
          }}
          className="w-full bg-transparent outline-none placeholder:text-[#dfe4f2]/80 text-white"
        />
      </label>
      {open && hits.length > 0 && (
        <ul role="listbox" aria-label="Pages" className="absolute z-30 left-0 right-0 mt-2 rounded-2xl bg-white shadow-xl border border-[#e2e8f7] py-1.5 text-[14px] text-[#0f1222]">
          {hits.map((p) => (
            <li key={p.path} role="option" aria-selected={false}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => go(p.path)} className="w-full text-left px-4 py-2.5 hover:bg-[#f3f5fb]">
                {p.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A small pop-up menu. Closes on outside click or Escape. */
function Menu({ label, trigger, children, align = "left", triggerClass }: { label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right"; triggerClass: string }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false)
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={triggerClass}>
        {trigger}
      </button>
      {open && (
        <div role="menu" className={`absolute z-40 mt-2 w-72 rounded-2xl bg-white text-[#0f1222] shadow-2xl border border-[#e2e8f7] py-2 ${align === "right" ? "right-0" : "left-0"}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

function MenuItem({ label, hint, onClick, danger }: { label: string; hint?: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={`w-full text-left px-4 py-2.5 hover:bg-[#f3f5fb] ${danger ? "text-[#b3261e]" : ""}`}>
      <span className="block text-[14px] font-semibold">{label}</span>
      {hint && <span className="block text-[12px]" style={{ color: COLORS.muted }}>{hint}</span>}
    </button>
  )
}

const Caret = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
)

function Banner({
  firstName,
  model,
  loading,
  team,
  readOnly,
}: {
  firstName: string
  model: DaybookModel | null
  loading: boolean
  team: string[]
  readOnly: boolean
}) {
  const navigate = useNavigate()
  const acct = useAccount()
  const hour = new Date().getHours()
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"
  const date = new Date().toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric" })
  const place = COUNTRIES[(acct.country || "").toUpperCase()] || acct.country
  const pending = model?.review.count ?? 0

  const businessLinks = (
    readOnly
      ? [
          { label: "Customers", path: "/customers", hint: "" },
          { label: "Reports", path: PATHS.reports, hint: "" },
        ]
      : [
          { label: "Business", path: PATHS.business, hint: "Your business overview" },
          { label: "Customers", path: "/customers", hint: "" },
          { label: "Online payments", path: "/payments", hint: "Accept card payments" },
          { label: "Plan & billing", path: "/billing", hint: "Your Tractbook subscription" },
          { label: "Account settings", path: "/account", hint: "Time zone and more" },
        ]
  ).filter((l) => acct.role !== "accountant" || !isBlockedForAccountant(l.path))

  const others = team.filter((r) => r !== "owner").slice(0, 3)

  return (
    <section
      aria-label="Daybook greeting"
      className="db-rise relative z-20 rounded-3xl md:rounded-t-none md:rounded-b-3xl text-white px-5 py-5 md:px-8 md:py-6 min-h-[360px] flex"
      style={{ background: "linear-gradient(135deg,#05070f 0%,#0a0f1d 60%,#0b1a14 100%)", ["--d" as string]: "0s" }}
    >
      <div aria-hidden className="absolute inset-0 overflow-hidden rounded-3xl md:rounded-t-none md:rounded-b-3xl pointer-events-none">
        <img src="/daybook/lines.svg" alt="" className="db-wave absolute left-0 w-full object-cover" style={{ top: -10, height: "115%", opacity: 0.3 }} />
        <img
          src="/daybook/wordmark.svg"
          alt=""
          className="absolute"
          style={{
            left: "18%",
            bottom: -4,
            width: "64%",
            opacity: 0.22,
            WebkitMaskImage: "linear-gradient(180deg,#000 0%,rgba(0,0,0,.3) 100%)",
            maskImage: "linear-gradient(180deg,#000 0%,rgba(0,0,0,.3) 100%)",
          }}
        />
      </div>

      <div className="relative z-10 mx-auto w-full max-w-[82rem] flex flex-col justify-between">
      <div className="grid gap-3 md:grid-cols-[1fr_minmax(260px,420px)_1fr] md:items-center">
        <Menu
          label="Business menu"
          triggerClass="justify-self-start flex items-center gap-2 text-[16px] font-semibold max-w-full"
          trigger={
            <>
              <span className="truncate">{acct.businessName || "Your business"}</span>
              <Caret />
            </>
          }
        >
          {(close) => (
            <>
              <div className="px-4 pt-2 pb-3 border-b border-[#eef1fb]">
                <div className="text-[15px] font-bold truncate">{acct.businessName || "Your business"}</div>
                <div className="text-[12px]" style={{ color: COLORS.muted }}>{place || "Business"}</div>
              </div>
              {businessLinks.map((l) => (
                <MenuItem key={l.path} label={l.label} hint={l.hint} onClick={() => { close(); navigate(l.path) }} />
              ))}
            </>
          )}
        </Menu>
        <QuickJump role={acct.role} />
        <div className="hidden md:block justify-self-end">
          <Menu
            label="Account menu"
            align="right"
            triggerClass="flex items-center justify-center w-10 h-10 rounded-full bg-brand-blue text-white text-[13px] font-bold border-2 border-white/30"
            trigger={<>{acct.initials || "T"}</>}
          >
            {(close) => (
              <>
                <div className="px-4 pt-2 pb-3 border-b border-[#eef1fb]">
                  <div className="text-[15px] font-bold truncate">{acct.fullName || "Your account"}</div>
                  <div className="text-[12px] truncate" style={{ color: COLORS.muted }}>{acct.email}</div>
                  {acct.role && <span className="inline-block mt-1.5 rounded-full bg-[#eef1fb] px-2.5 py-0.5 text-[11px] font-semibold text-brand-blue capitalize">{acct.role}</span>}
                </div>
                <MenuItem label="Account" hint="Your profile and settings" onClick={() => { close(); navigate("/account") }} />
                {!readOnly && <MenuItem label="Plan & billing" onClick={() => { close(); navigate("/billing") }} />}
                {!readOnly && <MenuItem label="Manage access" hint="Your team and accountant" onClick={() => { close(); navigate(PATHS.manageAccess) }} />}
                <div className="border-t border-[#eef1fb] mt-1 pt-1">
                  <MenuItem
                    label="Sign out"
                    danger
                    onClick={async () => {
                      close()
                      await supabase.auth.signOut()
                      navigate("/")
                    }}
                  />
                </div>
              </>
            )}
          </Menu>
        </div>
      </div>

      <div className="text-center my-6 md:my-8">
        <div className="text-[12px] font-bold tracking-[0.2em] text-white mb-2">DAYBOOK</div>
        <h1 className="text-[32px] md:text-[56px] leading-[1.1] tracking-[-0.02em] text-white mt-1 mb-2">
          <span className="font-normal text-[#e3e7f3]">{greeting},</span> <span className="font-semibold">{firstName || "there"}</span>
        </h1>
        <div className="text-[14px] text-[#aab4d4] mb-5">
          {date}
          {place ? ` · ${place}` : ""}
        </div>
        {loading ? (
          <span className="inline-flex items-center gap-2.5 rounded-full border border-white/25 bg-white/10 px-5 py-2.5 text-[14px] font-semibold">Checking your books…</span>
        ) : !model ? (
          <span className="inline-flex items-center gap-2.5 rounded-full border border-white/25 bg-white/10 px-5 py-2.5 text-[14px] font-semibold">
            <span className="w-2 h-2 rounded-full bg-[#f0a247]" />
            We could not load your books. Refresh to try again.
          </span>
        ) : (
          <button
            type="button"
            onClick={() => pending > 0 && navigate(PATHS.review)}
            className={`inline-flex items-center gap-2.5 rounded-full border border-white/25 bg-white/10 px-5 py-2.5 text-[14px] font-semibold ${pending > 0 ? "hover:bg-white/20" : "cursor-default"}`}
          >
            <span className="w-2 h-2 rounded-full" style={{ background: pending > 0 ? "#f0a247" : COLORS.green }} />
            {statusLine(pending)}
            {pending > 0 && <span className="opacity-85">Review →</span>}
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-4">
          <div>
            <div className="text-[12px] text-[#aab4d4] mb-1.5">Your team</div>
            <div className="flex">
              <span className="w-9 h-9 rounded-full bg-brand-blue text-white text-[12px] font-bold flex items-center justify-center border-2 border-[#0a0f1d]">{acct.initials || "T"}</span>
              {others.map((r, i) => (
                <span
                  key={`${r}-${i}`}
                  title={r}
                  className="w-9 h-9 rounded-full text-white text-[12px] font-bold flex items-center justify-center border-2 border-[#0a0f1d] -ml-2"
                  style={{ background: r === "accountant" ? COLORS.green : COLORS.orange }}
                >
                  {r.charAt(0).toUpperCase()}
                </span>
              ))}
            </div>
          </div>
          {!readOnly && (
            <button type="button" onClick={() => navigate(PATHS.manageAccess)} className="text-[14px] opacity-90 hover:opacity-100">
              Manage access →
            </button>
          )}
        </div>
        {!readOnly && (
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => navigate(PATHS.scan)} className="text-[14px] font-semibold opacity-90 hover:opacity-100 px-3 h-11">
              Scan receipt
            </button>
            <button type="button" onClick={() => navigate(PATHS.newInvoice)} className="bg-white text-[#05070f] font-bold text-[15px] rounded-xl px-5 h-12">
              + New invoice
            </button>
          </div>
        )}
      </div>
      </div>
    </section>
  )
}

function ListRow({ title, sub, amount, tone, lead, onClick }: { title: string; sub: string; amount?: string; tone?: "late" | "normal" | "in"; lead?: ReactNode; onClick?: () => void }) {
  const inner = (
    <>
      {lead}
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-[14px] font-semibold text-[#0f1222] truncate">{title}</span>
        <span className="block text-[12px] truncate" style={{ color: tone === "late" ? COLORS.orange : COLORS.muted }}>{sub}</span>
      </span>
      {amount && <span className="text-[14px] font-semibold text-[#0f1222] shrink-0" style={tone === "in" ? { color: COLORS.greenDark } : undefined}>{amount}</span>}
    </>
  )
  const cls = "w-full flex items-center gap-3 py-3 border-t border-[#eef1fb] first:border-t-0"
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} hover:bg-[#fafbff]`}>
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  )
}

const Initial = ({ text, bg = "#eef1fb", color = "#3d4a73" }: { text: string; bg?: string; color?: string }) => (
  <span className="w-9 h-9 rounded-full flex items-center justify-center text-[13px] font-bold shrink-0" style={{ background: bg, color }}>
    {text.charAt(0).toUpperCase() || "?"}
  </span>
)

export default function Daybook({ readOnly = false, firstName = "", topSlot }: { readOnly?: boolean; firstName?: string; topSlot?: ReactNode }) {
  const navigate = useNavigate()
  const acct = useAccount()
  const { loading, model, failed, team } = useDaybookData(acct.businessId)
  const [period, setPeriod] = useState<"month" | "year">("year")
  const name = firstName || (acct.hasName ? acct.fullName.split(" ")[0] : "")

  const biz = model?.business[period]
  const bizEmpty = !!biz && [biz.now, biz.before].every((p) => p.earned === 0 && p.spent === 0)
  const before = period === "year" ? "Last year" : "Last month"
  const monthsInOut = model ? model.months : []
  const flowMax = Math.max(1, ...monthsInOut.flatMap((m) => [m.cashIn, m.cashOut]))
  const flowIn = monthsInOut.reduce((s, m) => s + m.cashIn, 0)
  const flowOut = monthsInOut.reduce((s, m) => s + m.cashOut, 0)

  return (
    <div className="font-sans">
      <style>{CSS}</style>
      <Banner firstName={name} model={model} loading={loading} team={team} readOnly={readOnly} />
      <div className="flex flex-col gap-5 mt-5 md:mt-0 md:mx-auto md:max-w-[82rem] md:px-8 md:pt-6 md:pb-10">
        {topSlot}

        {failed.length > 0 && model && (
          <p role="status" className="rounded-xl bg-[#fff4e8] border border-[#f6dfc4] px-4 py-3 text-[13px] text-[#7a4a12]">
            Some numbers could not load: {failed.join(", ")}. The rest are fine. Refresh to try again.
          </p>
        )}

        {loading && <p className="text-[14px] text-center py-10" style={{ color: COLORS.muted }}>Loading your books…</p>}

        {model && (
          <>
            <div className="grid gap-5 lg:grid-cols-12">
              {/* Your accounts */}
              <Card label="Your accounts" d={2} className="lg:col-span-5">
                <Title>Your accounts</Title>
                {!model.hasBank ? (
                  <Empty action={readOnly ? undefined : { label: "Connect a bank", onClick: () => navigate(PATHS.banking) }}>No bank accounts are connected yet.</Empty>
                ) : (
                  <>
                    {model.bank.slice(0, 4).map((b) => (
                      <ListRow
                        key={b.id}
                        title={b.name}
                        sub={`${b.subtype ? b.subtype.replace(/^\w/, (c) => c.toUpperCase()) : "Account"}${b.mask ? ` · ••${b.mask}` : ""}`}
                        amount={formatMoney(b.cents)}
                        lead={<span className="w-10 h-10 rounded-xl bg-brand-blue text-white text-[11px] font-bold flex items-center justify-center shrink-0">{b.name.slice(0, 3).toUpperCase()}</span>}
                        onClick={() => navigate(PATHS.banking)}
                      />
                    ))}
                    <div className="flex items-center justify-between border-t border-[#e2e8f7] pt-3 mt-1 text-[14px]">
                      <span style={{ color: COLORS.muted }}>Cash in bank</span>
                      <span className="font-bold text-[#0f1222]">{formatMoney(model.cashInBank)}</span>
                    </div>
                  </>
                )}
              </Card>

              {/* Your business */}
              <Card label="Your business" d={3} className="lg:col-span-7">
                <div className="flex items-start justify-between gap-3 mb-4">
                  <h2 className="text-[19px] leading-tight text-[#0f1222]">Your business</h2>
                  <div role="group" aria-label="Period" className="flex rounded-lg border border-[#d5dcf0] overflow-hidden text-[12px] font-semibold">
                    {(["month", "year"] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        aria-pressed={period === p}
                        onClick={() => setPeriod(p)}
                        className={`px-3 h-8 ${period === p ? "bg-brand-blue text-white" : "bg-white text-[#3d4a73]"}`}
                      >
                        {p === "month" ? "Month so far" : "Year so far"}
                      </button>
                    ))}
                  </div>
                </div>
                {bizEmpty && <p className="text-[13px] mb-3" style={{ color: COLORS.muted }}>Numbers appear here as entries are posted to your books.</p>}
                <div className="grid sm:grid-cols-3 gap-5">
                  {biz &&
                    (
                      [
                        { label: "Earned so far", now: biz.now.earned, was: biz.before.earned, color: COLORS.green, series: model.months.map((m) => m.income), good: true },
                        { label: "Spent so far", now: biz.now.spent, was: biz.before.spent, color: COLORS.orange, series: model.months.map((m) => m.spent), good: false },
                        { label: "Profit so far", now: biz.now.profit, was: biz.before.profit, color: COLORS.blue, series: model.months.map((m) => m.profit), good: true },
                      ] as const
                    ).map((c, i) => {
                      const change = percentChange(c.now, c.was)
                      return (
                        <div key={c.label}>
                          <Sparkline values={[...c.series]} color={c.color} d={4 + i} />
                          <div className="text-[13px] mt-2" style={{ color: COLORS.muted }}>{c.label}</div>
                          <div className="text-[24px] font-bold text-[#0f1222] leading-tight">{formatMoney(c.now)}</div>
                          <div className="text-[12px]" style={{ color: COLORS.muted }}>
                            {before} {formatMoney(c.was)}
                            {change !== null && change !== 0 && <span style={{ color: (change > 0) === c.good ? COLORS.greenDark : COLORS.orange }}> · {change > 0 ? "up" : "down"} {Math.abs(change)}%</span>}
                          </div>
                        </div>
                      )
                    })}
                </div>
              </Card>
            </div>

            {/* Money in and out, your list, Klara's questions */}
            <section aria-label="Money and to-dos" style={delay(4)} className="db-rise db-card bg-white border border-[#e2e8f7] rounded-2xl overflow-hidden grid lg:grid-cols-[1.05fr_1fr_1fr]">
              <div className="p-5 md:p-6 flex flex-col gap-7">
                <div>
                  <h2 className="text-[19px] text-[#0f1222] leading-tight">Money coming in</h2>
                  <p className="text-[12px] mb-3" style={{ color: COLORS.muted }}>Accounts receivable</p>
                  <div className="flex items-center gap-3">
                    <Arrow color={COLORS.green} down />
                    <div>
                      <div className="text-[28px] font-bold leading-none text-[#0f1222]">{formatMoney(model.receivable.cents)}</div>
                      <div className="text-[13px] mt-1" style={{ color: COLORS.muted }}>
                        {model.receivable.count === 0 ? "No open invoices" : `${model.receivable.count} invoice${model.receivable.count === 1 ? " is" : "s are"} open`}
                      </div>
                    </div>
                  </div>
                  {model.receivable.cents > 0 && (
                    <div className="mt-4">
                      <div className="flex h-2 rounded-full overflow-hidden bg-[#eef1fb]">
                        <div className="db-seg" style={{ width: `${pct(model.receivable.overdueCents, model.receivable.cents)}%`, background: COLORS.orange }} />
                        <div className="db-seg" style={{ width: `${pct(model.receivable.notDueCents, model.receivable.cents)}%`, background: COLORS.grey }} />
                      </div>
                      <div className="flex justify-between text-[12px] mt-1.5" style={{ color: COLORS.muted }}>
                        <span><b className="text-[#0f1222] text-[13px]">{formatMoney(model.receivable.overdueCents)}</b> overdue</span>
                        <span><b className="text-[#0f1222] text-[13px]">{formatMoney(model.receivable.notDueCents)}</b> not due yet</span>
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  <h2 className="text-[19px] text-[#0f1222] leading-tight">Money going out</h2>
                  <p className="text-[12px] mb-3" style={{ color: COLORS.muted }}>Accounts payable</p>
                  <div className="flex items-center gap-3">
                    <Arrow color={COLORS.orange} />
                    <div>
                      <div className="text-[28px] font-bold leading-none text-[#0f1222]">{formatMoney(model.payable.cents)}</div>
                      <div className="text-[13px] mt-1" style={{ color: COLORS.muted }}>
                        {model.payable.count === 0 ? "No unpaid bills" : `${model.payable.count} bill${model.payable.count === 1 ? " is" : "s are"} waiting`}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-5 md:p-6 border-t lg:border-t-0 lg:border-l border-[#e2e8f7] flex flex-col">
                <h2 className="text-[19px] text-[#0f1222] leading-tight">Your list</h2>
                <p className="text-[12px] mb-2" style={{ color: COLORS.muted }}>Things to do next</p>
                {model.list.length === 0 ? (
                  <Empty>Nothing to collect or pay right now. Nicely done.</Empty>
                ) : (
                  <div>
                    {model.list.map((it) => (
                      <ListRow key={it.key} title={it.label} sub={it.sub} amount={formatMoney(it.cents)} tone={it.tone} onClick={() => navigate(it.path)} />
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-2.5 mt-auto pt-4">
                  <button type="button" onClick={() => navigate(PATHS.invoices)} className="btn-glass btn-glass-primary btn-glass-sm">Review invoices</button>
                  <button type="button" onClick={() => navigate(PATHS.bills)} className="btn-glass btn-glass-secondary btn-glass-sm">Review bills</button>
                </div>
              </div>

              <div className="p-5 md:p-6 border-t lg:border-t-0 lg:border-l border-[#f3e6cf] bg-[#fff8ee]">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-[19px] text-[#0f1222] leading-tight flex items-center gap-2">
                    Klara's questions
                    <span aria-hidden className="db-dot inline-block w-2 h-2 rounded-full" style={{ background: COLORS.green }} />
                  </h2>
                  {model.review.count > 0 && (
                    <button type="button" onClick={() => navigate(PATHS.review)} className="text-[13px] font-semibold text-brand-blue shrink-0">Answer →</button>
                  )}
                </div>
                <p className="text-[12px] mb-2" style={{ color: COLORS.muted }}>Klara checked everything else. These ones are yours to decide.</p>
                {model.review.items.length === 0 ? (
                  <Empty>Nothing is waiting for you right now.</Empty>
                ) : (
                  <div>
                    {model.review.items.map((q) => (
                      <ListRow
                        key={q.id}
                        title={q.name}
                        sub={[shortDate(q.date), q.account].filter(Boolean).join(", ")}
                        amount={formatMoney(q.cents)}
                        lead={<Initial text="?" bg="#e3e8fb" color="#3d4a73" />}
                        onClick={() => navigate(PATHS.review)}
                      />
                    ))}
                    {model.review.count > model.review.items.length && (
                      <p className="text-[12px] pt-2" style={{ color: COLORS.muted }}>and {model.review.count - model.review.items.length} more</p>
                    )}
                  </div>
                )}
              </div>
            </section>

            <div className="grid gap-5 lg:grid-cols-12">
              {/* Cash flow */}
              <Card label="Cash flow" d={5} className="lg:col-span-7">
                <Title sub={model.cashBasis === "bank" ? "Money in and out of your bank accounts, last six months. Moves between your own accounts are left out." : "From your invoices and expenses, last six months."}>
                  Cash flow
                </Title>
                {flowIn === 0 && flowOut === 0 ? (
                  <Empty>Your cash flow shows up here once money moves in your books.</Empty>
                ) : (
                  <>
                    <div className="flex items-center gap-4 text-[12px] mb-3" style={{ color: COLORS.muted }}>
                      <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: COLORS.green }} />Money in</span>
                      <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: COLORS.blue }} />Money out</span>
                    </div>
                    <div className="relative h-48 flex items-end gap-2 sm:gap-4 border-b border-[#e2e8f7]">
                      {[0.25, 0.5, 0.75].map((g) => (
                        <div key={g} aria-hidden className="absolute left-0 right-0 border-t border-dashed border-[#eef1fb]" style={{ bottom: `${g * 100}%` }} />
                      ))}
                      {monthsInOut.map((m, i) => (
                        <div key={m.key} className="relative flex-1 h-full flex items-end justify-center gap-1">
                          <div title={`${m.label}: in ${formatMoney(m.cashIn)}`} className="db-grow w-3 sm:w-4 rounded-t-md" style={{ ...delay(6 + i * 0.5), height: `${pct(m.cashIn, flowMax)}%`, background: COLORS.green }} />
                          <div title={`${m.label}: out ${formatMoney(m.cashOut)}`} className="db-grow w-3 sm:w-4 rounded-t-md" style={{ ...delay(6.3 + i * 0.5), height: `${pct(m.cashOut, flowMax)}%`, background: COLORS.blue }} />
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-2 sm:gap-4 mt-1.5">
                      {monthsInOut.map((m) => (
                        <div key={m.key} className="flex-1 text-center text-[12px]" style={{ color: COLORS.muted }}>{m.label}</div>
                      ))}
                    </div>
                    <div className="grid grid-cols-3 gap-3 mt-4 text-[12px]" style={{ color: COLORS.muted }}>
                      <div>In, six months<div className="text-[18px] font-bold" style={{ color: COLORS.greenDark }}>{formatMoney(flowIn)}</div></div>
                      <div>Out, six months<div className="text-[18px] font-bold text-[#0f1222]">{formatMoney(flowOut)}</div></div>
                      <div>Net<div className="text-[18px] font-bold text-[#0f1222]">{flowIn - flowOut >= 0 ? "+" : ""}{formatMoney(flowIn - flowOut)}</div></div>
                    </div>
                  </>
                )}
              </Card>

              {/* Where money went */}
              <Card label="Where money went" d={6} className="lg:col-span-5">
                <Title sub={`Spending in ${model.monthLabel}`}>Where money went</Title>
                {model.where.length === 0 ? (
                  <Empty>Spending shows up here once expenses are posted this month.</Empty>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center gap-6">
                    <Donut values={model.where.map((w) => w.cents)} colors={model.where.map((_, i) => SPLIT[i] || COLORS.grey)} center={formatMoney(model.whereTotal).replace(/\.00$/, "")} sub={`spent in ${model.monthLabel}`} />
                    <ul className="w-full flex flex-col gap-2.5 text-[14px]">
                      {model.where.map((w, i) => (
                        <li key={w.name} className="flex items-center gap-2.5">
                          <i className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: SPLIT[i] || COLORS.grey }} />
                          <span className="flex-1 min-w-0 truncate text-[#0f1222]">{w.name}</span>
                          <span className="font-semibold text-[#0f1222]">{formatMoney(w.cents)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>
            </div>

            <div className="grid gap-5 lg:grid-cols-3">
              {/* Invoice status */}
              <Card label="Invoice status" d={7}>
                <Title>Invoice status</Title>
                {model.invoiceStatus.total === 0 ? (
                  <Empty action={readOnly ? undefined : { label: "Create your first invoice", onClick: () => navigate(PATHS.newInvoice) }}>No invoices yet.</Empty>
                ) : (
                  <>
                    <Gauge
                      values={[model.invoiceStatus.paid, model.invoiceStatus.sent, model.invoiceStatus.overdue, model.invoiceStatus.draft]}
                      colors={[COLORS.green, COLORS.blue, COLORS.orange, COLORS.grey]}
                      total={model.invoiceStatus.total}
                    />
                    <ul className="mt-5 flex flex-col gap-2.5 text-[13px]">
                      {(
                        [
                          ["Paid", model.invoiceStatus.paid, COLORS.green],
                          ["Sent", model.invoiceStatus.sent, COLORS.blue],
                          ["Overdue", model.invoiceStatus.overdue, COLORS.orange],
                          ["Draft", model.invoiceStatus.draft, COLORS.grey],
                        ] as const
                      ).map(([label, n, color]) => (
                        <li key={label} className="flex items-center gap-3">
                          <span className="w-16 font-semibold" style={{ color: label === "Draft" ? COLORS.muted : color }}>{label}</span>
                          <span className="flex-1 h-1.5 rounded-full bg-[#eef1fb] overflow-hidden">
                            <span className="db-seg block h-full rounded-full" style={{ width: `${pct(n, model.invoiceStatus.total)}%`, background: color }} />
                          </span>
                          <span className="w-6 text-right text-[#0f1222] font-semibold">{n}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Card>

              {/* GST/HST */}
              <Card label="GST/HST" d={8} className="flex flex-col">
                <Title sub={model.gst ? `Estimate for ${model.gst.label}, from posted entries.` : undefined}>GST/HST</Title>
                {!model.gst ? (
                  <Empty>No GST/HST accounts were found in your chart of accounts.</Empty>
                ) : (
                  <>
                    <div className="text-[34px] font-bold leading-none text-[#0f1222]">{formatMoney(model.gst.toRemit)}</div>
                    <div className="text-[13px] mt-1 mb-5" style={{ color: COLORS.muted }}>{model.gst.toRemit < 0 ? "refund expected" : "to remit"}</div>
                    {(
                      [
                        ["Collected on sales", model.gst.collected, COLORS.blue],
                        ["Paid on expenses", model.gst.paid, COLORS.green],
                      ] as const
                    ).map(([label, cents, color]) => (
                      <div key={label} className="mb-3">
                        <div className="flex justify-between text-[13px] mb-1">
                          <span style={{ color: COLORS.muted }}>{label}</span>
                          <span className="font-semibold text-[#0f1222]">{formatMoney(cents)}</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#eef1fb] overflow-hidden">
                          <div className="db-seg h-full rounded-full" style={{ width: `${pct(Math.max(cents, 0), Math.max(model.gst!.collected, model.gst!.paid, 1))}%`, background: color }} />
                        </div>
                      </div>
                    ))}
                    <button type="button" onClick={() => navigate(PATHS.reports)} className="mt-auto pt-3 text-left text-[14px] font-semibold text-brand-blue">Open reports →</button>
                  </>
                )}
              </Card>

              {/* Latest activity */}
              <Card label="Latest activity" d={9}>
                <div className="flex items-start justify-between">
                  <Title>Latest activity</Title>
                  <button type="button" onClick={() => navigate(PATHS.journal)} className="text-[13px] font-semibold text-brand-blue">All →</button>
                </div>
                {model.latest.length === 0 ? (
                  <Empty>Posted entries appear here as they happen.</Empty>
                ) : (
                  model.latest.map((a) => (
                    <ListRow key={a.id} title={a.label} sub={a.sub} amount={formatMoney(a.cents)} lead={<Initial text={a.label} />} onClick={() => navigate(PATHS.journal)} />
                  ))
                )}
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
