import { useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { useChart } from "../../hooks/useChart"
import { buildRows, guessLayout, parseCsv, type Layout } from "../../lib/statementCsv"

interface ManualAccount {
  id: string
  name: string | null
  mask: string | null
}

const CAN_IMPORT_ROLES = ["owner", "admin"]
const CHUNK = 500
const MAX_ROWS = 10000
const MAX_BYTES = 5 * 1024 * 1024

const input = "h-11 rounded-lg border border-[#cfcfcf] bg-white px-3 text-[14px] w-full"
const label = "block text-[13px] font-semibold text-gray-700 mb-1"

function money(value: number) {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(value)
}

export default function ImportStatement() {
  const navigate = useNavigate()
  const acct = useAccount()
  const businessId = acct.businessId
  const canImport = CAN_IMPORT_ROLES.includes(acct.role)
  const { accounts: chart } = useChart(businessId)

  const [manualAccounts, setManualAccounts] = useState<ManualAccount[]>([])
  const [choice, setChoice] = useState<string>("new")
  const [institution, setInstitution] = useState("TD Canada Trust")
  const [name, setName] = useState("")
  const [mask, setMask] = useState("")
  const [ledgerId, setLedgerId] = useState("")

  const [fileName, setFileName] = useState("")
  const [rows, setRows] = useState<string[][]>([])
  const [layout, setLayout] = useState<Layout | null>(null)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ inserted: number; skipped: number } | null>(null)

  const bankLinkable = useMemo(
    () => chart.filter((a) => a.is_active && (a.account_type === "asset" || a.account_type === "liability")),
    [chart]
  )

  useEffect(() => {
    if (!ledgerId && bankLinkable.length > 0) {
      setLedgerId((bankLinkable.find((a) => a.code === "1010") || bankLinkable[0]).id)
    }
  }, [bankLinkable, ledgerId])

  const loadAccounts = useCallback(async () => {
    if (!businessId) return
    const [conns, accts] = await Promise.all([
      supabase.from("bank_connections").select("id, provider").eq("business_id", businessId),
      supabase.from("bank_accounts").select("id, connection_id, name, mask").eq("business_id", businessId).order("name"),
    ])
    if (conns.error || accts.error) {
      setError("Could not load your bank accounts.")
      return
    }
    const manualIds = new Set((conns.data || []).filter((c) => c.provider === "manual").map((c) => c.id as string))
    const list = (accts.data || []).filter((a) => manualIds.has(a.connection_id as string)) as ManualAccount[]
    setManualAccounts(list)
    setChoice((current) => (current === "new" && list.length > 0 ? list[0].id : current))
  }, [businessId])

  useEffect(() => {
    if (acct.loading) return
    loadAccounts()
  }, [acct.loading, loadAccounts])

  async function onFile(file: File | undefined) {
    setError(null)
    setResult(null)
    if (!file) return
    if (file.size > MAX_BYTES) {
      setError("That file is larger than 5 MB. Export a shorter date range.")
      return
    }
    const parsed = parseCsv(await file.text())
    if (parsed.length === 0) {
      setError("That file has no rows. Make sure you exported it as CSV.")
      return
    }
    setFileName(file.name)
    setRows(parsed)
    setLayout(guessLayout(parsed))
  }

  const built = useMemo(() => (layout ? buildRows(rows, layout) : null), [rows, layout])
  const width = Math.max(...rows.slice(0, 50).map((r) => r.length), 0)
  const firstData = rows[layout?.hasHeader ? 1 : 0] || []

  function colName(i: number) {
    const head = layout?.hasHeader ? (rows[0]?.[i] || "").trim() : ""
    const sample = (firstData[i] || "").trim().slice(0, 24)
    return `${i + 1}. ${head || "Column"}${sample ? ` (${sample})` : ""}`
  }

  function update(patch: Partial<Layout>) {
    setLayout((l) => (l ? { ...l, ...patch } : l))
  }

  async function runImport() {
    if (!businessId || !built || built.rows.length === 0) return
    if (built.rows.length > MAX_ROWS) {
      setError(`That is more than ${MAX_ROWS.toLocaleString()} rows. Import one month or quarter at a time.`)
      return
    }
    setBusy(true)
    setError(null)

    let accountId = choice
    if (choice === "new") {
      if (!name.trim()) {
        setError("Give the account a name, like TD Chequing.")
        setBusy(false)
        return
      }
      const { data, error: createError } = await supabase.rpc("create_manual_bank_account", {
        p_business_id: businessId,
        p_institution: institution,
        p_name: name,
        p_mask: mask,
        p_ledger_account_id: ledgerId,
      })
      if (createError || !data) {
        setError(createError?.message || "Could not create the bank account.")
        setBusy(false)
        return
      }
      accountId = data as string
      setChoice(accountId)
    }

    let inserted = 0
    let skipped = 0
    for (let i = 0; i < built.rows.length; i += CHUNK) {
      const slice = built.rows.slice(i, i + CHUNK).map((r) => ({ date: r.date, description: r.description, amount: r.amount }))
      const { data, error: importError } = await supabase.rpc("import_bank_rows", { p_bank_account_id: accountId, p_rows: slice })
      if (importError) {
        setError(`${importError.message}${inserted > 0 ? ` (${inserted} rows were already imported; importing again is safe.)` : ""}`)
        setBusy(false)
        await loadAccounts()
        return
      }
      inserted += Number((data as { inserted?: number })?.inserted || 0)
      skipped += Number((data as { skipped?: number })?.skipped || 0)
    }
    setResult({ inserted, skipped })
    setRows([])
    setLayout(null)
    setFileName("")
    setBusy(false)
    await loadAccounts()
  }

  const colOptions = Array.from({ length: width }, (_, i) => (
    <option key={i} value={i}>
      {colName(i)}
    </option>
  ))

  return (
    <div className="px-6 py-6 md:p-0">
      <div className="max-w-4xl">
        <button type="button" onClick={() => navigate("/banking")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <h1 className="text-[26px] mb-1">Import a bank statement</h1>
        <p className="text-[14px] text-gray-500 mb-6">
          Upload a CSV from your bank. The transactions land unsorted, and Klara sorts them on the Agents page. Importing the same file twice never creates duplicates.
        </p>

        {!canImport && !acct.loading && <p className="text-sm text-gray-500 mb-4">Only the business owner can import transactions.</p>}
        {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}

        {result && (
          <div className="rounded-2xl border border-[#cfe5d8] bg-[#f1f8f4] p-5 mb-6">
            <div className="text-[16px] font-semibold mb-1">
              Imported {result.inserted} new transaction{result.inserted === 1 ? "" : "s"}
              {result.skipped > 0 ? `, ${result.skipped} were already here.` : "."}
            </div>
            <p className="text-[14px] text-gray-600 mb-4">Next, open Agents and run Klara to sort them. Nothing reaches your books until you approve it.</p>
            <div className="flex gap-3">
              <button type="button" onClick={() => navigate("/agents")} className="h-11 px-5 rounded-full bg-brand-blue text-white text-[14px] font-semibold">Open Agents</button>
              <button type="button" onClick={() => navigate("/banking/transactions")} className="h-11 px-5 rounded-full border border-[#cfcfcf] bg-white text-[14px] font-semibold">View transactions</button>
            </div>
          </div>
        )}

        {/* 1. Account */}
        <section className="rounded-2xl border border-[#e2e2e2] bg-white p-5 mb-5">
          <h2 className="text-[16px] font-semibold mb-3">1. Which bank account is this?</h2>
          <label className={label} htmlFor="acct-choice">Account</label>
          <select id="acct-choice" value={choice} onChange={(e) => setChoice(e.target.value)} className={`${input} mb-3`} disabled={busy}>
            {manualAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name || "Account"}
                {a.mask ? ` (ending ${a.mask})` : ""}
              </option>
            ))}
            <option value="new">+ New account</option>
          </select>
          {choice === "new" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={label} htmlFor="inst">Bank</label>
                <input id="inst" className={input} value={institution} onChange={(e) => setInstitution(e.target.value)} />
              </div>
              <div>
                <label className={label} htmlFor="aname">Account name</label>
                <input id="aname" className={input} placeholder="TD Chequing" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div>
                <label className={label} htmlFor="mask">Last 4 digits (optional)</label>
                <input id="mask" className={input} maxLength={4} value={mask} onChange={(e) => setMask(e.target.value.replace(/\D/g, ""))} />
              </div>
              <div>
                <label className={label} htmlFor="ledger">Matches this account in your chart</label>
                <select id="ledger" className={input} value={ledgerId} onChange={(e) => setLedgerId(e.target.value)}>
                  {bankLinkable.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} {a.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </section>

        {/* 2. File */}
        <section className="rounded-2xl border border-[#e2e2e2] bg-white p-5 mb-5">
          <h2 className="text-[16px] font-semibold mb-3">2. Choose the CSV file</h2>
          <input
            type="file"
            accept=".csv,.txt,text/csv"
            aria-label="Statement CSV file"
            disabled={busy || !canImport}
            onChange={(e) => onFile(e.target.files?.[0])}
            className="block w-full text-[14px] text-gray-600 file:mr-4 file:cursor-pointer file:rounded-lg file:border-0 file:bg-[#0b3fd0] file:px-4 file:py-2 file:text-[14px] file:font-medium file:text-white hover:file:bg-[#0a35ad]"
          />
          <p className="text-xs text-gray-500 mt-2">Have an Excel file? In Excel choose File, Save As, then CSV, and upload that.</p>
        </section>

        {/* 3. Check and import */}
        {layout && built && (
          <section className="rounded-2xl border border-[#e2e2e2] bg-white p-5 mb-5">
            <h2 className="text-[16px] font-semibold mb-1">3. Check it looks right</h2>
            <p className="text-[13px] text-gray-500 mb-4">{fileName}. We guessed the columns. Change anything that looks wrong.</p>

            <label className="flex items-center gap-2 text-[14px] mb-4">
              <input type="checkbox" checked={layout.hasHeader} onChange={(e) => update({ hasHeader: e.target.checked })} />
              The first row is column titles
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
              <div>
                <label className={label} htmlFor="c-date">Date</label>
                <select id="c-date" className={input} value={layout.dateCol} onChange={(e) => update({ dateCol: Number(e.target.value) })}>{colOptions}</select>
              </div>
              <div>
                <label className={label} htmlFor="c-desc">Description</label>
                <select id="c-desc" className={input} value={layout.descCol} onChange={(e) => update({ descCol: Number(e.target.value) })}>{colOptions}</select>
              </div>
              <div>
                <label className={label} htmlFor="c-fmt">Date order</label>
                <select id="c-fmt" className={input} value={layout.dateFormat} onChange={(e) => update({ dateFormat: e.target.value as Layout["dateFormat"] })}>
                  <option value="mdy">Month / Day / Year</option>
                  <option value="dmy">Day / Month / Year</option>
                  <option value="ymd">Year-Month-Day</option>
                </select>
              </div>
            </div>

            <div className="mb-4">
              <div className={label}>Amounts are in</div>
              <div className="flex flex-wrap gap-4 text-[14px] mb-3">
                <label className="flex items-center gap-2">
                  <input type="radio" name="mode" checked={layout.mode === "split"} onChange={() => update({ mode: "split" })} />
                  Two columns (money out and money in)
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="mode" checked={layout.mode === "signed"} onChange={() => update({ mode: "signed" })} />
                  One column (negative = money out)
                </label>
              </div>
              {layout.mode === "split" ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={label} htmlFor="c-out">Money out (withdrawals, debits)</label>
                    <select id="c-out" className={input} value={layout.outCol} onChange={(e) => update({ outCol: Number(e.target.value) })}>{colOptions}</select>
                  </div>
                  <div>
                    <label className={label} htmlFor="c-in">Money in (deposits, credits)</label>
                    <select id="c-in" className={input} value={layout.inCol} onChange={(e) => update({ inCol: Number(e.target.value) })}>{colOptions}</select>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={label} htmlFor="c-amt">Amount</label>
                    <select id="c-amt" className={input} value={layout.amountCol} onChange={(e) => update({ amountCol: Number(e.target.value) })}>{colOptions}</select>
                  </div>
                  <label className="flex items-center gap-2 text-[14px] sm:mt-7">
                    <input type="checkbox" checked={layout.positiveIsOut} onChange={(e) => update({ positiveIsOut: e.target.checked })} />
                    Positive numbers are money out (common for credit cards)
                  </label>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-[#f7f7f7] p-4 mb-4 text-[14px]">
              <div className="font-semibold mb-1">{built.summary.count} transactions ready</div>
              <div className="text-gray-600">
                Money in {money(built.summary.moneyIn)} · Money out {money(built.summary.moneyOut)}
                {built.summary.from ? ` · ${built.summary.from} to ${built.summary.to}` : ""}
              </div>
            </div>

            {built.rows.length > 0 && (
              <div className="overflow-x-auto mb-4">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-[#f7f7f7] text-left text-xs font-semibold text-[#545454]">
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Description</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {built.rows.slice(0, 8).map((r) => (
                      <tr key={r.line} className="border-t border-[#e2e2e2]">
                        <td className="px-3 py-2 whitespace-nowrap">{r.date}</td>
                        <td className="px-3 py-2">{r.description}</td>
                        <td className={`px-3 py-2 text-right font-semibold ${r.amount < 0 ? "text-[#bb433e]" : "text-[#2e7053]"}`}>{money(r.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {built.rows.length > 8 && <p className="text-xs text-gray-500 mt-2">Showing the first 8 of {built.rows.length}.</p>}
              </div>
            )}

            {built.problems.length > 0 && (
              <div className="rounded-xl border border-[#f0d9a8] bg-[#fff9ec] p-4 mb-4 text-[13px]">
                <div className="font-semibold mb-1">{built.problems.length} row{built.problems.length === 1 ? "" : "s"} will be skipped</div>
                <ul className="text-gray-700 list-disc pl-5">
                  {built.problems.slice(0, 5).map((p) => (
                    <li key={p.line}>Line {p.line}: {p.reason}</li>
                  ))}
                </ul>
                {built.problems.length > 5 && <p className="text-gray-500 mt-1">and {built.problems.length - 5} more.</p>}
              </div>
            )}

            <button
              type="button"
              onClick={runImport}
              disabled={busy || !canImport || built.rows.length === 0}
              className="h-11 px-6 rounded-full bg-brand-blue text-white text-[14px] font-semibold disabled:opacity-50"
            >
              {busy ? "Importing..." : `Import ${built.rows.length} transaction${built.rows.length === 1 ? "" : "s"}`}
            </button>
          </section>
        )}
      </div>
    </div>
  )
}
