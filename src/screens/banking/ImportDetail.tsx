import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate, useParams, useSearchParams } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { useToast } from "../../components/ui/Toast"
import ConfirmDialog from "../../components/ui/ConfirmDialog"
import TxnFilterBar from "../../components/ui/TxnFilterBar"
import { NO_FILTER, filterTxns, isFiltered, sortTxns, type TxnFilter, type TxnSort, type TxnSortKey } from "../../lib/txnFilters"
import { STATEMENT_BUCKET, proofLabel, sha256Hex, shortHash, totalsOf, type ImportBatch, type SetAsideRow } from "../../lib/statementImports"

type Tab = "uploaded" | "prepared" | "notimported" | "balance"
const TABS: { key: Tab; label: string }[] = [
  { key: "uploaded", label: "What you uploaded" },
  { key: "prepared", label: "What Klara prepared" },
  { key: "notimported", label: "Not imported" },
  { key: "balance", label: "Balance check" },
]

interface PreparedRow {
  source_row: number | null
  posted_date: string
  name: string
  amount: number
}

const PAGE = 200
const money = (v: number) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(v)
const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" })

export default function ImportDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const toast = useToast()
  const acct = useAccount()
  const isOwner = acct.role === "owner"
  const canSee = ["owner", "admin"].includes(acct.role)

  const [batch, setBatch] = useState<ImportBatch | null>(null)
  const [missing, setMissing] = useState(false)
  const [tab, setTab] = useState<Tab>("prepared")
  const [prepared, setPrepared] = useState<PreparedRow[]>([])
  const [setAside, setSetAside] = useState<SetAsideRow[]>([])
  const [grid, setGrid] = useState<string[][] | null>(null)
  const [fingerprint, setFingerprint] = useState<"checking" | "match" | "mismatch" | "unavailable">("checking")
  const [shown, setShown] = useState(PAGE)
  const [filter, setFilter] = useState<TxnFilter>(NO_FILTER)
  const [sort, setSort] = useState<TxnSort>({ key: "row", dir: "asc" })
  const [loadError, setLoadError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [reason, setReason] = useState("")
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const [me, setMe] = useState<string | null>(null)
  const [fixing, setFixing] = useState<string | null>(null)
  const [fixDate, setFixDate] = useState("")
  const [fixAmount, setFixAmount] = useState("")
  const [fixDesc, setFixDesc] = useState("")
  const [fixError, setFixError] = useState<string | null>(null)
  const [fixBusy, setFixBusy] = useState(false)

  const load = useCallback(async () => {
    if (!id) return
    const { data, error } = await supabase.from("bank_import_batches").select("*").eq("id", id).maybeSingle()
    if (error || !data) {
      setMissing(true)
      return
    }
    setBatch(data as ImportBatch)
    const aside = await supabase.from("bank_import_set_aside").select("id, source_row, kind, reason, row_text, needs_look, added_at").eq("batch_id", id).order("source_row", { ascending: true })
    // Every transaction is read, 1,000 at a time, so the totals are never short.
    const all: PreparedRow[] = []
    for (let from = 0; from < 50000; from += 1000) {
      const page = await supabase.from("bank_transactions").select("source_row, posted_date, name, amount").eq("import_batch_id", id).order("source_row", { ascending: true }).range(from, from + 999)
      const got = (page.data || []) as PreparedRow[]
      all.push(...got)
      if (page.error || got.length < 1000) break
    }
    setPrepared(all)
    setSetAside((aside.data || []) as SetAsideRow[])
  }, [id])

  useEffect(() => {
    if (acct.loading || !canSee) return
    void load()
    supabase.auth.getUser().then((r) => setMe(r.data?.user?.id || null)).catch(() => undefined)
  }, [acct.loading, canSee, load])

  // The original file is fetched when its tab opens, and checked against the fingerprint saved at upload.
  useEffect(() => {
    if (tab !== "uploaded" || !batch || grid !== null || batch.file_deleted_at) return
    let cancelled = false
    ;(async () => {
      try {
        const { data: blob, error } = await supabase.storage.from(STATEMENT_BUCKET).download(batch.storage_path)
        if (error || !blob) throw new Error("download")
        const same = (await sha256Hex(blob)) === batch.file_sha256
        const { readStatementSheets } = await import("../../lib/statementFile")
        const sheets = await readStatementSheets(new File([blob], batch.file_name))
        const pick = sheets.find((s) => s.name === batch.sheet_name) || sheets[0]
        if (cancelled) return
        setFingerprint(same ? "match" : "mismatch")
        setGrid(pick?.grid || [])
      } catch {
        if (cancelled) return
        setFingerprint("unavailable")
        setLoadError("Could not open the original file.")
        setGrid([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [tab, batch, grid])

  const visible = useMemo(() => sortTxns(filterTxns(prepared, filter), sort), [prepared, filter, sort])
  const totals = useMemo(() => totalsOf(prepared), [prepared])
  const shownTotals = useMemo(() => totalsOf(visible), [visible])
  const filtering = isFiltered(filter)
  const importedRows = useMemo(() => new Set(prepared.map((p) => p.source_row).filter((n): n is number => n !== null)), [prepared])
  const asideRows = useMemo(() => new Set(setAside.map((s) => s.source_row)), [setAside])

  async function downloadOriginal() {
    if (!batch) return
    const { data: blob, error } = await supabase.storage.from(STATEMENT_BUCKET).download(batch.storage_path)
    if (error || !blob) {
      toast({ tone: "error", title: "Could not download the file", body: "Please try again." })
      return
    }
    const same = (await sha256Hex(blob)) === batch.file_sha256
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = batch.file_name
    a.click()
    URL.revokeObjectURL(url)
    toast(same
      ? { title: "Original file downloaded", body: "Its fingerprint matches the file you uploaded." }
      : { tone: "warning", title: "Original file downloaded", body: "Warning: its fingerprint does NOT match the file you uploaded." })
  }

  function openFix(s: SetAsideRow) {
    setFixing(s.id)
    setFixDate("")
    setFixAmount("")
    setFixDesc(s.row_text.replace(/\s*\|\s*/g, " ").trim())
    setFixError(null)
  }

  async function addRow() {
    if (!fixing) return
    const amount = Number(fixAmount.replace(/[$,\s]/g, ""))
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fixDate)) return setFixError("Enter the date as year-month-day, for example 2026-11-05.")
    if (!Number.isFinite(amount) || amount === 0) return setFixError("Enter an amount that is not zero. Use a minus sign for money out.")
    if (fixDesc.trim() === "") return setFixError("Enter a description.")
    setFixBusy(true)
    setFixError(null)
    const { error } = await supabase.rpc("add_set_aside_row", { p_set_aside_id: fixing, p_date: fixDate, p_amount: amount, p_description: fixDesc.trim() })
    setFixBusy(false)
    if (error) return setFixError(error.message)
    setFixing(null)
    toast({ title: "Added to Klara", body: "This row is now one of the imported transactions and is in your audit log." })
    await load()
  }

  async function deleteFile() {
    if (!batch) return
    setBusy(true)
    const { data, error } = await supabase.rpc("delete_bank_import_file", { p_batch_id: batch.id, p_reason: reason })
    if (error) {
      setBusy(false)
      setConfirmDelete(false)
      toast({ tone: "error", title: "The file was not deleted", body: error.message })
      return
    }
    const path = (data as { storage_path?: string } | null)?.storage_path || batch.storage_path
    const removed = await supabase.storage.from(STATEMENT_BUCKET).remove([path])
    setBusy(false)
    setConfirmDelete(false)
    setReason("")
    setTyped("")
    setGrid(null)
    toast(removed.error
      ? { tone: "warning", title: "Deleted from your records", body: "The stored copy could not be removed just now. Ask support to finish removing it." }
      : { title: "Original file deleted", body: "A permanent record of this deletion was added to your audit log." })
    await load()
  }

  if (!canSee && !acct.loading) return <p className="text-sm text-gray-500">Only the business owner or an admin can see import history.</p>
  if (missing) {
    return (
      <div className="max-w-3xl">
        <p className="mb-4 text-sm text-gray-600">We could not find that import.</p>
        <button type="button" onClick={() => navigate("/banking/imports")} className="h-10 rounded-lg border border-brand-blue bg-white px-5 text-[14px] font-semibold text-brand-blue">Back to Import history</button>
      </div>
    )
  }
  if (!batch) return <p className="text-sm text-gray-500">Loading...</p>

  const p = proofLabel(batch)
  const justDone = search.get("done") === "1"
  const tone = { ok: "bg-[#e6f4e8] text-[#1f6b2a]", bad: "bg-[#fde8e6] text-[#8a1c14]", none: "bg-[#eef0f6] text-gray-700" }[p.tone]
  const box = "rounded-2xl border border-[#e2e2e2] bg-white"
  const th = "whitespace-nowrap px-3 py-3 text-[12px] font-bold tracking-wider text-gray-600"

  // A heading that sorts its column. Clicking it again reverses the order.
  const sortHead = (key: TxnSortKey, label: string, right = false) => {
    const active = sort.key === key
    return (
      <th className={`${th} ${right ? "text-right" : ""}`} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
        <button type="button" onClick={() => { setSort({ key, dir: active && sort.dir === "asc" ? "desc" : "asc" }); setShown(PAGE) }} className="font-bold tracking-wider">
          {label} <span aria-hidden="true" className={active ? "text-brand-blue" : "text-gray-400"}>{active ? (sort.dir === "asc" ? "\u25B2" : "\u25BC") : "\u2195"}</span>
        </button>
      </th>
    )
  }

  return (
    <div className="max-w-7xl">
      <button type="button" onClick={() => navigate("/banking/imports")} className="mb-3 text-[14px] font-semibold text-brand-blue hover:underline">Import history</button>

      {justDone && (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#e6f4e8] px-5 py-4 text-[14px] text-[#1f6b2a]">
          <span>{batch.imported_count} transaction{batch.imported_count === 1 ? "" : "s"} imported. Your original file is saved here. Klara will sort the transactions. Nothing reaches your books until you approve it.</span>
          <button type="button" onClick={() => navigate("/agents")} className="h-9 rounded-lg bg-brand-blue px-4 text-[13px] font-semibold text-white">Go to Klara</button>
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-[24px]">{batch.file_name}</h1>
          <p className="mt-1 text-[14px] text-gray-600">
            {batch.account_name || "Deleted account"}
            {batch.sheet_name ? `, sheet ${batch.sheet_name}` : ""}. Imported {day(batch.created_at)}{me && batch.imported_by === me ? " by you" : ""}.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          {!batch.file_deleted_at && <button type="button" onClick={downloadOriginal} className="h-10 rounded-lg border border-brand-blue bg-white px-5 text-[14px] font-semibold text-brand-blue">Download original file</button>}
          {!batch.file_deleted_at && isOwner && <button type="button" onClick={() => setConfirmDelete(true)} className="h-10 rounded-lg border border-[#bb433e] bg-white px-5 text-[14px] font-semibold text-[#bb433e]">Delete original file</button>}
        </div>
      </div>

      <div className={`${box} mb-5 grid grid-cols-2 gap-4 p-5 text-[14px] sm:grid-cols-4`}>
        <div><div className="text-[12px] text-gray-500">In your file</div><div className="text-[20px] font-bold">{batch.total_rows}</div></div>
        <div><div className="text-[12px] text-gray-500">Imported</div><div className="text-[20px] font-bold">{batch.imported_count}</div></div>
        <div><div className="text-[12px] text-gray-500">Set aside</div><div className="text-[20px] font-bold">{batch.set_aside_count}</div></div>
        <div><div className="text-[12px] text-gray-500">Balance check</div><span className={`mt-1 inline-block rounded-full px-3 py-1 text-[12px] font-bold ${tone}`}>{p.text}</span></div>
        <div className="col-span-2 sm:col-span-4 border-t border-[#eee] pt-3 text-[13px] text-gray-700">
          Our totals of the imported rows: money in <strong>{money(totals.moneyIn)}</strong>, money out <strong>{money(totals.moneyOut)}</strong>, net <strong>{money(totals.net)}</strong>. These are not totals from your bank.
        </div>
        <div className="col-span-2 sm:col-span-4 text-[13px] text-gray-600">
          {batch.reader_source === "klara" ? `Klara read the layout (${batch.reader_confidence || "unrated"} confidence).` : batch.reader_source === "rules" ? "Columns were matched with our standard rules." : ""}
          {batch.skipped_count > 0 ? ` ${batch.skipped_count} were already in Tractbook and were skipped.` : ""}
          {" "}File fingerprint (SHA-256): <span className="font-mono" title={batch.file_sha256}>{shortHash(batch.file_sha256)}</span>
        </div>
      </div>

      {batch.file_deleted_at && (
        <div role="note" className="mb-5 rounded-2xl bg-[#fde8e6] px-5 py-4 text-[14px] text-[#8a1c14]">
          The original file was deleted on {day(batch.file_deleted_at)}. Reason: {batch.file_delete_reason}. The fingerprint and the counts are kept, and the deletion is in your audit log.
        </div>
      )}

      <div role="tablist" aria-label="Import details" className="mb-4 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => { setTab(t.key); setShown(PAGE) }} className={`h-10 rounded-full px-5 text-[14px] font-semibold ${tab === t.key ? "bg-brand-blue text-white" : "border border-[#9aa6cf] bg-white"}`}>{t.label}</button>
        ))}
      </div>

      {tab === "uploaded" && (
        <section className={`${box} p-5`}>
          {batch.file_deleted_at ? (
            <p className="text-[14px] text-gray-600">The original file is no longer stored.</p>
          ) : grid === null ? (
            <p className="text-[14px] text-gray-600">Opening your original file...</p>
          ) : (
            <>
              {fingerprint === "match" && <p className="mb-3 rounded-lg bg-[#e6f4e8] px-3 py-2 text-[13px] text-[#1f6b2a]">This is exactly the file you uploaded. Its fingerprint matches.</p>}
              {fingerprint === "mismatch" && <p role="alert" className="mb-3 rounded-lg bg-[#fde8e6] px-3 py-2 text-[13px] text-[#8a1c14]">Warning: this file does not match the fingerprint saved when it was uploaded.</p>}
              {loadError && <p role="alert" className="mb-3 text-sm text-red-600">{loadError}</p>}
              <div className="mb-3 flex flex-wrap gap-4 text-[12px] text-gray-600">
                <span><span className="mr-1 inline-block h-3 w-3 border-l-4 border-[#3DAE49] align-middle" />Imported</span>
                <span><span className="mr-1 inline-block h-3 w-3 border-l-4 border-[#d99a00] align-middle" />Set aside</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <tbody>
                    {grid.slice(0, shown).map((r, i) => {
                      const n = i + 1
                      const edge = importedRows.has(n) ? "border-[#3DAE49]" : asideRows.has(n) ? "border-[#d99a00]" : "border-transparent"
                      return (
                        <tr key={n} className="border-b border-[#f3f3f3]">
                          <td className={`border-l-4 ${edge} w-14 px-3 py-1.5 text-gray-500`}>{n}</td>
                          {r.slice(0, 12).map((c, j) => <td key={j} className="max-w-[240px] truncate px-3 py-1.5">{c}</td>)}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {grid.length > shown && <button type="button" onClick={() => setShown((n) => n + PAGE)} className="mt-3 h-9 rounded-lg border border-brand-blue bg-white px-4 text-[13px] font-semibold text-brand-blue">Show more rows ({grid.length - shown} left)</button>}
            </>
          )}
        </section>
      )}

      {tab === "prepared" && (
        <>
          {prepared.length > 0 && (
            <div className="mb-3">
              <TxnFilterBar value={filter} onChange={(f) => { setFilter(f); setShown(PAGE) }} />
            </div>
          )}
          <section className={`${box} overflow-x-auto`}>
            <table className="w-full min-w-[640px] text-left text-[14px]">
              <thead><tr className="border-b border-[#eee]">{sortHead("row", "ROW")}{sortHead("date", "DATE")}{sortHead("description", "DESCRIPTION")}{sortHead("out", "MONEY OUT", true)}{sortHead("in", "MONEY IN", true)}</tr></thead>
              <tbody>
                {visible.slice(0, shown).map((t, i) => (
                  <tr key={`${t.source_row}-${i}`} className="border-b border-[#f3f3f3] last:border-b-0">
                    <td className="w-20 px-3 py-2 text-gray-500">{t.source_row ?? ""}</td>
                    <td className="w-32 whitespace-nowrap px-3 py-2">{t.posted_date}</td>
                    <td className="px-3 py-2">{t.name}</td>
                    <td className="w-36 whitespace-nowrap px-3 py-2 text-right">{Number(t.amount) < 0 ? money(Math.abs(Number(t.amount))) : ""}</td>
                    <td className="w-36 whitespace-nowrap px-3 py-2 text-right text-[#1f6b2a]">{Number(t.amount) > 0 ? money(Number(t.amount)) : ""}</td>
                  </tr>
                ))}
              </tbody>
              {visible.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-[#d9d9d9] bg-[#f8f9ff] font-bold">
                    <td className="px-3 py-2" colSpan={3}>{filtering ? `Total of ${shownTotals.count} matching transactions (of ${totals.count})` : `Total of ${totals.count} transactions`}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">{money(shownTotals.moneyOut)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right text-[#1f6b2a]">{money(shownTotals.moneyIn)}</td>
                  </tr>
                  <tr className="bg-[#f8f9ff]">
                    <td className="px-3 pb-2 text-[13px] text-gray-600" colSpan={3}>Net (money in minus money out). Our totals of these rows, not the bank&apos;s.</td>
                    <td className="whitespace-nowrap px-3 pb-2 text-right text-[13px] font-semibold" colSpan={2}>{money(shownTotals.net)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
            {prepared.length === 0 && <p className="px-5 py-4 text-[14px] text-gray-600">No transactions from this import are in Tractbook.</p>}
            {prepared.length > 0 && visible.length === 0 && <p className="px-5 py-4 text-[14px] text-gray-600">No transactions match these filters.</p>}
            {visible.length > shown && <div className="p-3"><button type="button" onClick={() => setShown((n) => n + PAGE)} className="h-9 rounded-lg border border-brand-blue bg-white px-4 text-[13px] font-semibold text-brand-blue">Show more ({visible.length - shown} left)</button></div>}
          </section>
        </>
      )}

      {tab === "notimported" && (
        <section className={`${box} overflow-x-auto`}>
          {batch.file_deleted_at ? (
            <p className="px-5 py-4 text-[14px] text-gray-600">These rows were removed together with the original file.</p>
          ) : setAside.length === 0 ? (
            <p className="px-5 py-4 text-[14px] text-gray-600">Every row in the file was imported.</p>
          ) : (
            <table className="w-full min-w-[560px] text-left text-[14px]">
              <thead><tr className="border-b border-[#eee]"><th className={th}>ROW</th><th className={th}>WHY IT WAS SET ASIDE</th><th className={th}>WHAT YOUR FILE SAYS</th><th className={th}></th></tr></thead>
              <tbody>
                {setAside.map((s) => (
                  <Fragment key={s.id}>
                    <tr className="border-b border-[#f3f3f3] align-top last:border-b-0">
                      <td className="px-3 py-2 text-gray-500">{s.source_row}</td>
                      <td className="px-3 py-2">{s.reason}</td>
                      <td className="max-w-[420px] break-words px-3 py-2">{s.row_text}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        {s.added_at ? <span className="rounded-full bg-[#e6f4e8] px-3 py-1 text-[12px] font-bold text-[#1f6b2a]">Added to Klara</span>
                          : s.needs_look ? <button type="button" onClick={() => openFix(s)} className="h-9 rounded-lg border border-brand-blue bg-white px-4 text-[13px] font-semibold text-brand-blue">Add to Klara</button>
                          : <span className="text-[12px] text-gray-500">Left out on purpose</span>}
                      </td>
                    </tr>
                    {fixing === s.id && (
                      <tr className="border-b border-[#f3f3f3] bg-[#f8f9ff]">
                        <td colSpan={4} className="px-4 py-4">
                          <p className="mb-3 text-[13px] text-gray-600">Check the row against your statement, then fill in what is missing. Money out is a minus amount.</p>
                          <div className="flex flex-wrap items-end gap-3">
                            <label className="text-[12px] font-semibold text-gray-700">Date (YYYY-MM-DD)<input value={fixDate} onChange={(e) => setFixDate(e.target.value)} placeholder="2026-11-05" className="mt-1 block h-10 w-40 rounded-lg border border-gray-300 bg-white px-3 text-[14px] font-normal" /></label>
                            <label className="text-[12px] font-semibold text-gray-700">Amount<input value={fixAmount} onChange={(e) => setFixAmount(e.target.value)} placeholder="-25.00" className="mt-1 block h-10 w-36 rounded-lg border border-gray-300 bg-white px-3 text-[14px] font-normal" /></label>
                            <label className="min-w-[240px] flex-1 text-[12px] font-semibold text-gray-700">Description<input value={fixDesc} onChange={(e) => setFixDesc(e.target.value)} className="mt-1 block h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-[14px] font-normal" /></label>
                            <button type="button" disabled={fixBusy} onClick={addRow} className="h-10 rounded-lg bg-brand-blue px-5 text-[14px] font-semibold text-white disabled:opacity-50">{fixBusy ? "Adding..." : "Add this row"}</button>
                            <button type="button" disabled={fixBusy} onClick={() => setFixing(null)} className="h-10 rounded-lg border border-gray-300 bg-white px-4 text-[14px] font-semibold">Cancel</button>
                          </div>
                          {fixError && <p role="alert" className="mt-2 text-[13px] text-red-600">{fixError}</p>}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {tab === "balance" && (
        <section className={`${box} p-5 text-[14px]`}>
          {batch.proof ? (
            <>
              <p className="mb-3">{batch.proof.message}</p>
              <dl className="grid max-w-md grid-cols-2 gap-y-2">
                <dt className="text-gray-600">Money in</dt><dd className="text-right font-medium">{money(batch.proof.moneyIn)}</dd>
                <dt className="text-gray-600">Money out</dt><dd className="text-right font-medium">{money(batch.proof.moneyOut)}</dd>
                {batch.proof.opening !== null && <><dt className="text-gray-600">Opening balance</dt><dd className="text-right font-medium">{money(batch.proof.opening)}</dd></>}
                {batch.proof.closing !== null && <><dt className="text-gray-600">Closing balance in the file</dt><dd className="text-right font-medium">{money(batch.proof.closing)}</dd></>}
                {batch.proof.expectedClosing !== null && <><dt className="text-gray-600">Closing balance worked out</dt><dd className="text-right font-medium">{money(batch.proof.expectedClosing)}</dd></>}
              </dl>
            </>
          ) : (
            <p className="text-gray-600">No balance check was recorded for this import.</p>
          )}
        </section>
      )}

      <ConfirmDialog
        open={confirmDelete}
        title="Delete the original file?"
        tone="danger"
        confirmLabel="Delete original file"
        busy={busy}
        reason={{ label: "Why are you deleting it?", value: reason, onChange: setReason, placeholder: "For example: uploaded to the wrong account" }}
        requireText={{ word: batch.file_name, value: typed, onChange: setTyped }}
        onCancel={() => { setConfirmDelete(false); setReason(""); setTyped("") }}
        onConfirm={deleteFile}
      >
        This removes your stored copy of <strong>{batch.file_name}</strong> and the rows that were set aside. The {batch.imported_count} imported transactions stay. The fingerprint, the counts and a record of who deleted it and why are kept permanently. If any of its transactions are already in your books, the file cannot be deleted.
      </ConfirmDialog>
    </div>
  )
}
