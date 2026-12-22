import { useNavigate } from "react-router-dom"
import BottomNav from "../../components/BottomNav"

interface Step {
  title: string
  detail: string
  path: string
  soon?: boolean
}

// The order follows how an accountant reads the books: where the money is, what happened,
// how it is sorted, how it is recorded, and where it ends up.
const STEPS: Step[] = [
  { title: "Banking", detail: "The accounts you have connected", path: "/banking" },
  { title: "Transactions", detail: "Money in and out, ready to match or categorize", path: "/banking/transactions" },
  { title: "Chart of accounts", detail: "The list of accounts every transaction is sorted into", path: "/accounting/chart-of-accounts" },
  { title: "Journal entries", detail: "Each money event written as debits and credits", path: "/accounting/journal-entries" },
  { title: "Audit log", detail: "Who voided, deleted or changed what, and why", path: "/accounting/audit-log" },
  { title: "General ledger", detail: "Every entry, grouped by account with a running balance", path: "/accounting/general-ledger" },
  { title: "Reports", detail: "Profit and loss, balance sheet, and tax summaries", path: "/accounting/reports" },
]

export default function AccountingHub() {
  const navigate = useNavigate()

  return (
    <div className="h-screen glass-screen flex flex-col overflow-hidden md:h-auto md:overflow-visible">
      <div className="flex-1 overflow-y-auto px-6 pt-6 pb-28 md:p-0 md:overflow-visible max-w-5xl w-full">
        <h1 className="text-[26px] mb-1">Accounting</h1>
        <p className="text-[14px] text-gray-500 mb-6">
          From the bank to your reports. Tractbook prepares the entries, and you approve them.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {STEPS.map((s, i) => (
            <button
              key={s.title}
              type="button"
              onClick={() => navigate(s.path)}
              className="text-left rounded-2xl border border-[#e2e2e2] bg-white p-5 flex flex-col gap-3 min-h-[132px] hover:border-brand-blue/50 transition-colors"
            >
              <div className="flex items-center justify-between">
                <span className="w-8 h-8 rounded-full bg-brand-blue/10 text-brand-blue text-[14px] font-semibold flex items-center justify-center">
                  {i + 1}
                </span>
                {s.soon && <span className="text-[11px] font-semibold text-[#545454] bg-[#ECEEF1] rounded-full px-2 py-1">Soon</span>}
              </div>
              <div>
                <div className="text-[16px] font-semibold">{s.title}</div>
                <div className="text-[13px] text-gray-500 mt-0.5">{s.detail}</div>
              </div>
            </button>
          ))}
        </div>
      </div>
      <BottomNav active="accounting" />
    </div>
  )
}
