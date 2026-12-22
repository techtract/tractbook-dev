// The list of reports shown on the Reports home. A report with no `to` is not built yet.
export interface ReportDef {
  id: string
  name: string
  desc: string
  group: string
  to?: string
  tag?: string
}

export const GROUPS: { name: string; blurb: string }[] = [
  { name: "Financial statements", blurb: "The year-end pack, in the order your accountant reads it" },
  { name: "Books and ledgers", blurb: "The detail behind the statements" },
  { name: "Customers and suppliers", blurb: "Who owes you, and who you owe" },
  { name: "Sales tax", blurb: "GST/HST stays separate from the statements" },
  { name: "Review and audit", blurb: "Who changed what, and why" },
]

export const REPORTS: ReportDef[] = [
  { id: "balance-sheet", group: "Financial statements", name: "Balance sheet", desc: "Assets, liabilities and equity, with last year alongside", to: "/accounting/reports/balance-sheet" },
  { id: "income-statement", group: "Financial statements", name: "Income statement and retained earnings", desc: "One statement, profit rolled into retained earnings", to: "/accounting/reports/income-statement" },
  { id: "cash-flow", group: "Financial statements", name: "Statement of cash flows", desc: "Prepared only when your accountant asks for it", tag: "On request" },
  { id: "notes", group: "Financial statements", name: "Notes to the statements", desc: "Basis of accounting (accrual) and key policies", to: "/accounting/reports/notes" },
  { id: "compilation", group: "Financial statements", name: "Compilation report", desc: "Signed by your accountant's firm, not by Tractbook", tag: "From your accountant" },
  { id: "trial-balance", group: "Books and ledgers", name: "Trial balance", desc: "Every account with its debit or credit balance", to: "/accounting/reports/trial-balance" },
  { id: "general-ledger", group: "Books and ledgers", name: "General ledger", desc: "All posted lines, account by account", to: "/accounting/general-ledger" },
  { id: "journal-entries", group: "Books and ledgers", name: "Journal entries", desc: "Every entry, in the order it was posted", to: "/accounting/journal-entries" },
  { id: "chart-of-accounts", group: "Books and ledgers", name: "Chart of accounts", desc: "Your account list with current balances", to: "/accounting/chart-of-accounts" },
  { id: "aged-receivables", group: "Customers and suppliers", name: "Aged receivables", desc: "Unpaid invoices by how overdue they are", tag: "Soon" },
  { id: "aged-payables", group: "Customers and suppliers", name: "Aged payables", desc: "Unpaid bills by due date", tag: "Soon" },
  { id: "gst-summary", group: "Sales tax", name: "GST/HST summary by period", desc: "Collected, paid and net owing", tag: "Soon" },
  { id: "gst-letter", group: "Sales tax", name: "GST/HST letter", desc: "A letter for your accountant to file from", tag: "Soon" },
  { id: "audit-log", group: "Review and audit", name: "Audit log", desc: "Voids, deletions and edits with reasons", to: "/accounting/audit-log" },
]
