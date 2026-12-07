import { useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { proofLabel, type ImportBatch } from "../../lib/statementImports"

const CAN_SEE_ROLES = ["owner", "admin"]

const chip = {
  ok: "bg-[#e6f4e8] text-[#1f6b2a]",
  bad: "bg-[#fde8e6] text-[#8a1c14]",
  none: "bg-[#eef0f6] text-gray-700",
}

export default function ImportHistory() {
  const navigate = useNavigate()
  const acct = useAccount()
  const businessId = acct.businessId
  const canSee = CAN_SEE_ROLES.includes(acct.role)
  const [rows, setRows] = useState<ImportBatch[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (acct.loading || !businessId || !canSee) return
    let cancelled = false
    ;(async () => {
      const { data, error: e } = await supabase
        .from("bank_import_batches")
        .select("*")
        .eq("business_id", businessId)
        .order("created_at", { ascending: false })
        .limit(200)
      if (cancelled) return
      if (e) setError("Could not load your import history.")
      else setRows((data || []) as ImportBatch[])
    })()
    return () => {
      cancelled = true
    }
  }, [acct.loading, businessId, canSee])

  return (
    <div className="max-w-5xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px]">Import history</h1>
          <p className="mt-1 text-[14px] text-gray-600">Every statement you imported, with your original file and what was set aside.</p>
        </div>
        <button type="button" onClick={() => navigate("/banking/import")} className="h-10 rounded-lg bg-brand-blue px-5 text-[14px] font-semibold text-white">Import a statement</button>
      </div>

      {!canSee && !acct.loading && <p className="text-sm text-gray-500">Only the business owner or an admin can see import history.</p>}
      {error && <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>}
      {canSee && rows === null && !error && <p className="text-sm text-gray-500">Loading...</p>}
      {canSee && rows !== null && rows.length === 0 && (
        <div className="rounded-2xl border border-[#e2e2e2] bg-white p-8 text-center">
          <h2 className="mb-1 text-[18px] font-bold">No imports yet</h2>
          <p className="text-[14px] text-gray-600">When you import a statement, it appears here with your original file.</p>
        </div>
      )}
      {canSee && rows !== null && rows.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-[#e2e2e2] bg-white">
          <table className="w-full min-w-[760px] text-left text-[14px]">
            <thead>
              <tr className="border-b border-[#eee] text-[12px] tracking-wider text-gray-600">
                <th className="px-4 py-3 font-bold">DATE</th>
                <th className="px-4 py-3 font-bold">FILE</th>
                <th className="px-4 py-3 font-bold">ACCOUNT</th>
                <th className="px-4 py-3 text-right font-bold">IN FILE</th>
                <th className="px-4 py-3 text-right font-bold">IMPORTED</th>
                <th className="px-4 py-3 text-right font-bold">SET ASIDE</th>
                <th className="px-4 py-3 font-bold">BALANCE CHECK</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => {
                const p = proofLabel(b)
                return (
                  <tr key={b.id} className="cursor-pointer border-b border-[#f3f3f3] last:border-b-0 hover:bg-[#f8f9ff]">
                    <td className="whitespace-nowrap px-4 py-3">{new Date(b.created_at).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" })}</td>
                    <td className="max-w-[260px] px-4 py-3">
                      <button type="button" onClick={() => navigate(`/banking/imports/${b.id}`)} className="block max-w-full truncate text-left font-semibold text-brand-blue hover:underline">{b.file_name}</button>
                      <div className="mt-0.5 flex flex-wrap gap-1.5 text-[12px] text-gray-500">
                        {b.sheet_name && <span>Sheet {b.sheet_name}</span>}
                        {b.file_deleted_at && <span className="rounded-full bg-[#fde8e6] px-2 text-[#8a1c14]">File deleted</span>}
                        {b.status === "importing" && <span className="rounded-full bg-[#fff4d6] px-2 text-[#7a5600]">Not finished</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3">{b.account_name || "Deleted account"}</td>
                    <td className="px-4 py-3 text-right">{b.total_rows}</td>
                    <td className="px-4 py-3 text-right font-semibold">{b.imported_count}</td>
                    <td className="px-4 py-3 text-right">{b.set_aside_count}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-3 py-1 text-[12px] font-bold ${chip[p.tone]}`}>{p.text}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
