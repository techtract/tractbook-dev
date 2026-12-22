import { useCallback, useEffect, useState } from "react"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { downloadText } from "../../lib/ledger"

interface AuditRow {
  id: string
  created_at: string
  action: string
  table_name: string | null
  record_id: string | null
  actor_id: string | null
  actor_email: string | null
  details: Record<string, unknown> | null
}

type Tone = "bad" | "ok" | "warn" | "plain"

const TONE: Record<Tone, string> = {
  bad: "bg-[#fdecea] text-[#bb433e]",
  ok: "bg-[#e8f5e6] text-[#25692A]",
  warn: "bg-[#fff3d1] text-[#7a5200]",
  plain: "bg-gray-100 text-gray-700",
}

const GROUPS: { key: string; label: string; actions: string[] | null }[] = [
  { key: "voids", label: "Voids and deletions", actions: ["journal_entry.void", "journal_entry.deleted", "journal_entries.purged_voided", "bank_imports.file_deleted"] },
  { key: "journal", label: "All journal entry activity", actions: ["journal_entry.created", "journal_entry.adjusted", "journal_entry.posted", "journal_entry.void", "journal_entry.deleted", "journal_entry.reclassified", "journal_entries.purged_voided"] },
  { key: "imports", label: "Bank imports", actions: ["bank_imports.started", "bank_imports.completed", "bank_imports.edited", "bank_imports.file_deleted"] },
  { key: "all", label: "Everything", actions: null },
]

const PAGE = 100
const field = "h-10 rounded-xl border border-gray-300 px-3 text-[13px] bg-white"

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "")

type EditPart = { date?: string; description?: string; amount?: number }

function editLines(d: Record<string, unknown>): string[] {
  const list = Array.isArray(d.edits) ? (d.edits as { row?: number; from?: EditPart; to?: EditPart }[]) : []
  const out: string[] = []
  for (const e of list) {
    const f = e.from || {}
    const t = e.to || {}
    const parts: string[] = []
    if (f.date !== t.date) parts.push(`date ${f.date ?? ""} -> ${t.date ?? ""}`)
    if (f.description !== t.description) parts.push(`description "${f.description ?? ""}" -> "${t.description ?? ""}"`)
    if (f.amount !== t.amount) parts.push(`amount ${f.amount ?? ""} -> ${t.amount ?? ""}`)
    out.push(`Row ${e.row ?? "?"}: ${parts.join("; ")}`)
  }
  return out
}

function describe(r: AuditRow): { label: string; detail: string; tone: Tone } {
  const d = r.details || {}
  const num = str(d.entry_number)
  switch (r.action) {
    case "journal_entry.void":
      return { label: "Voided", detail: `${num}${str(d.void_reason) ? ` - ${str(d.void_reason)}` : ""}`, tone: "bad" }
    case "journal_entry.deleted":
      return { label: str(d.status) === "void" ? "Permanently deleted" : "Draft deleted", detail: `${num}${str(d.status) ? ` (was ${str(d.status)})` : ""}`, tone: "bad" }
    case "journal_entries.purged_voided":
      return { label: "Purged voided entries", detail: `${str(d.deleted)} deleted, ${str(d.skipped)} skipped`, tone: "bad" }
    case "journal_entry.created":
      return { label: "Created", detail: `${num}${str(d.memo) ? ` - ${str(d.memo)}` : ""}`, tone: "plain" }
    case "journal_entry.adjusted":
      return { label: "Adjusting entry", detail: `${num}${str(d.memo) ? ` - ${str(d.memo)}` : ""}`, tone: "warn" }
    case "journal_entry.posted":
      return { label: "Posted", detail: num, tone: "ok" }
    case "journal_entry.reclassified":
      return { label: "Reclassified", detail: str(d.reason), tone: "warn" }
    case "bank_imports.started":
      return { label: "Import started", detail: str(d.file_name), tone: "plain" }
    case "bank_imports.completed":
      return { label: "Import completed", detail: str(d.file_name), tone: "ok" }
    case "bank_imports.edited":
      return { label: "Rows edited before import", detail: `${str(d.edited_rows)} row(s) in ${str(d.file_name)}`, tone: "warn" }
    case "bank_imports.file_deleted":
      return { label: "Original file deleted", detail: `${str(d.file_name)}${str(d.reason) ? ` - ${str(d.reason)}` : ""}`, tone: "bad" }
    default: {
      const raw = JSON.stringify(d)
      return { label: r.action, detail: raw.length > 140 ? `${raw.slice(0, 140)}...` : raw === "{}" ? "" : raw, tone: "plain" }
    }
  }
}

const when = (iso: string) => new Date(iso).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" })

export default function AuditLog() {
  const acct = useAccount()
  const allowed = ["owner", "admin", "accountant"].includes(acct.role)
  const [group, setGroup] = useState("voids")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")
  const [rows, setRows] = useState<AuditRow[]>([])
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 300)
    return () => clearTimeout(t)
  }, [searchInput])

  const load = useCallback(
    async (offset: number) => {
      if (!acct.businessId) return
      setLoading(true)
      setError(null)
      const actions = GROUPS.find((g) => g.key === group)?.actions ?? null
      const { data, error: rpcError } = await supabase.rpc("list_audit_log", {
        p_business_id: acct.businessId,
        p_actions: actions,
        p_from: from || null,
        p_to: to || null,
        p_search: search.trim() || null,
        p_limit: PAGE,
        p_offset: offset,
      })
      setLoading(false)
      if (rpcError) {
        setError(rpcError.message)
        return
      }
      const got = (data || []) as AuditRow[]
      setRows((prev) => (offset === 0 ? got : [...prev, ...got]))
      setMore(got.length === PAGE)
    },
    [acct.businessId, group, from, to, search],
  )

  useEffect(() => {
    if (!acct.loading && allowed) void load(0)
  }, [acct.loading, allowed, load])

  function exportCsv() {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
    const out = [["When", "Who", "Action", "Details"].map(esc).join(",")]
    for (const r of rows) {
      const x = describe(r)
      out.push([when(r.created_at), r.actor_email || "System", x.label, x.detail].map(esc).join(","))
    }
    downloadText(`audit-log-${new Date().toISOString().slice(0, 10)}.csv`, out.join("\n"))
  }

  if (!acct.loading && !allowed) {
    return <div className="px-6 py-6 md:p-0"><p className="text-sm text-gray-500">Only the business owner, an admin or an accountant can read the audit log.</p></div>
  }

  return (
    <div className="px-6 py-6 md:p-0">
      <h1 className="text-[26px]">Audit log</h1>
      <p className="mb-5 mt-1 max-w-3xl text-[14px] text-gray-600">Who did what, and when. Voided and deleted entries keep their reason here, even after they are permanently removed.</p>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="What to show" className={field}>
          {GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
        </select>
        <label className="flex items-center gap-2 text-[13px] text-gray-600">From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} /></label>
        <label className="flex items-center gap-2 text-[13px] text-gray-600">To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} /></label>
        <input type="search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search number, reason or person" aria-label="Search the audit log" className={`${field} w-72`} />
        <button type="button" disabled={rows.length === 0} onClick={exportCsv} className="h-10 rounded-full border border-gray-300 px-4 text-[13px] font-semibold disabled:opacity-50">Download CSV</button>
      </div>

      {error && <p role="alert" className="mb-3 text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead>
            <tr className="bg-[#f8f9ff] text-left text-[11px] uppercase tracking-wide text-gray-500">
              <th className="px-4 py-2.5">When</th><th className="px-4">Who</th><th className="px-4">What</th><th className="px-4">Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const x = describe(r)
              const changes = r.action === "bank_imports.edited" ? editLines(r.details || {}) : []
              return (
                <tr key={r.id} className="border-t border-[#e2e8f7] align-top">
                  <td className="whitespace-nowrap px-4 py-3 text-gray-600">{when(r.created_at)}</td>
                  <td className="px-4 py-3">{r.actor_email || "System"}</td>
                  <td className="px-4 py-3"><span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${TONE[x.tone]}`}>{x.label}</span></td>
                  <td className="px-4 py-3">
                    {x.detail}
                    {changes.length > 0 && (
                      <details className="mt-1 text-[13px] text-gray-600">
                        <summary className="cursor-pointer font-semibold">Show changes</summary>
                        <ul className="mt-1 list-disc pl-5">{changes.slice(0, 50).map((c, i) => <li key={i}>{c}</li>)}</ul>
                        {changes.length > 50 && <p className="mt-1">and {changes.length - 50} more</p>}
                      </details>
                    )}
                  </td>
                </tr>
              )
            })}
            {!loading && rows.length === 0 && !error && (
              <tr><td colSpan={4} className="px-4 py-10 text-center text-gray-500">Nothing matches these filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex items-center gap-3">
        {loading && <span className="text-[13px] text-gray-500">Loading...</span>}
        {!loading && more && <button type="button" onClick={() => void load(rows.length)} className="h-10 rounded-full border border-gray-300 px-5 text-[13px] font-semibold">Show more</button>}
      </div>
    </div>
  )
}