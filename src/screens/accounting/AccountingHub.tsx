import { useNavigate } from "react-router-dom"
import DesktopShell from "../../components/desktop/DesktopShell"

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
  { title: "Chart of accounts", detail: "The list of accounts every transaction is sorted into", path: "/coming-soon/chart-of-accounts", soon: true },
  { title: "Journal entries", detail: "Each money event written as debits and credits", path: "/coming-soon/journal-entries", soon: true },
  { title: "General ledger", detail: "Every entry, grouped by account with a running balance", path: "/coming-soon/general-ledger", soon: true },
  { title: "Reports", detail: "Profit and loss, balance sheet, and tax summaries", path: "/coming-soon/reports", soon: true },
]

export default function AccountingHub() {
  const navigate = useNavigate()

  return (
    <DesktopShell>
      <div className="max-w-5xl">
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
              className="text-left rounded-2xl border border-[#e5e7eb] bg-white p-5 flex flex-col gap-3 min-h-[132px] hover:border-brand-blue/50 transition-colors"
            >
              <div className="flex items-center justify-between">
                <span className="w-8 h-8 rounded-full bg-brand-blue/10 text-brand-blue text-[14px] font-semibold flex items-center justify-center">
                  {i + 1}
                </span>
                {s.soon && <span className="text-[11px] font-semibold text-[#5B6472] bg-[#ECEEF1] rounded-full px-2 py-1">Soon</span>}
              </div>
              <div>
                <div className="text-[16px] font-semibold">{s.title}</div>
                <div className="text-[13px] text-gray-500 mt-0.5">{s.detail}</div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </DesktopShell>
  )
}
