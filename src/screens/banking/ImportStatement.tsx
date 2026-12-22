import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"
import { useChart } from "../../hooks/useChart"
import { useToast } from "../../components/ui/Toast"
import ConfirmDialog from "../../components/ui/ConfirmDialog"
import { downloadText } from "../../lib/ledger"
import { parseDate } from "../../lib/statementCsv"
import { cleanStatement, guessCleanLayout, withFixedRows, type CleanLayout, type CleanResult, type CleanTx, type StatementKind, computeProof } from "../../lib/statementClean"
import { applySavedMapping, toSavedMapping, type SavedMapping } from "../../lib/statementMapping"
import type { AiConfidence } from "../../lib/statementAi"
import { STATEMENT_BUCKET, mimeFor, setAsidePayload, sha256Hex } from "../../lib/statementImports"
import { SAMPLE_BANK_CSV, SAMPLE_CARD_CSV } from "../../lib/statementSamples"

interface ManualAccount {
  id: string
  name: string | null
  mask: string | null
}

type Step = "upload" | "reading" | "found" | "map" | "preparing" | "review"

const CAN_IMPORT_ROLES = ["owner", "admin"]
const CHUNK = 500

const box = "rounded-2xl border border-[#e2e2e2] bg-white"
const input = "h-11 rounded-lg border border-[#cfcfcf] bg-white px-3 text-[14px] w-full"
const label = "block text-[13px] font-semibold text-gray-700 mb-1"
const outlineBtn = "h-10 px-5 rounded-lg border border-brand-blue bg-white text-brand-blue text-[14px] font-semibold disabled:opacity-50"
const primaryBtn = "h-10 px-6 rounded-lg bg-brand-blue text-white text-[14px] font-semibold disabled:opacity-50"

const NO_ROWS: CleanTx[] = []

const QUOTES = [
  "Every cent has a home. Klara is finding each one.",
  "Good books start with a clean file.",
  "Debits on the left, credits on the right, and everything in balance.",
  "A reconciled month is a quiet month.",
  "Small entries, tidy books, no surprises.",
]

const READ_STAGES = ["Opening your file", "Finding the heading row", "Matching the columns", "Checking the first transactions"]

const STAGES = ["Reading your file", "Cleaning your rows", "Checking the totals", "Setting aside anything unclear", "Your file is ready"]

type RowEdit = { date?: string; description?: string; amount?: string }

function editAmount(v: string): number | null {
  const n = Number(v.replace(/[$,\s]/g, ""))
  return Number.isFinite(n) && n !== 0 ? Math.round(n * 100) / 100 : null
}

function editDateOk(v: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !!parseDate(v, "ymd")
}

function editHasProblem(e: RowEdit): boolean {
  return (e.date !== undefined && !editDateOk(e.date)) || (e.description !== undefined && e.description.trim() === "") || (e.amount !== undefined && editAmount(e.amount) === null)
}

function money(value: number) {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(value)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, import.meta.env.MODE === "test" ? 0 : ms))

function Stepper({ step }: { step: Step }) {
  const n = step === "upload" || step === "reading" ? 1 : step === "found" || step === "map" ? 2 : 3
  const items = ["UPLOAD", "MAP DATA", "IMPORT"]
  return (
    <ol aria-label="Steps" className="flex items-start justify-between rounded-2xl bg-white px-6 sm:px-12 py-5 mb-8">
      {items.map((t, i) => {
        const num = i + 1
        const done = num < n
        const active = num === n
        return (
          <li key={t} className="relative flex flex-1 flex-col items-center gap-2" aria-current={active ? "step" : undefined}>
            {i > 0 && <span aria-hidden="true" className={`absolute right-1/2 top-[13px] h-[2px] w-full ${num <= n ? "bg-brand-blue" : "bg-[#d5d9e8]"}`} />}
            <span className={`relative z-10 flex h-[26px] w-[26px] items-center justify-center rounded-full border-2 text-[12px] font-bold ${active ? "border-[#3DAE49] bg-[#3DAE49] text-white" : done ? "border-brand-blue bg-brand-blue text-white" : "border-[#9aa6cf] bg-white text-gray-600"}`}>
              {done ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
              ) : (
                num
              )}
            </span>
            <span className={`text-[12px] tracking-wide ${active ? "font-bold text-gray-900" : "text-gray-500"}`}>{t}</span>
          </li>
        )
      })}
    </ol>
  )
}

function Tick() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" role="img" aria-label="Matched" className="shrink-0">
      <circle cx="12" cy="12" r="11" fill="#3DAE49" />
      <path d="M7 12.5l3.5 3.5L17 9" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function FieldRow({ title, hint, required, value, onChange, options }: { title: string; hint?: string; required?: boolean; value: number; onChange: (v: number) => void; options: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-[#c9d2f0] px-5 py-3.5">
      <div className="min-w-[160px] flex-1">
        <div className="text-[15px] font-medium">
          {title}
          {required && <span className="ml-2 text-[12px] font-bold text-[#B3261E]">Required</span>}
        </div>
        {hint && <div className="mt-0.5 text-[12px] text-gray-500">{hint}</div>}
      </div>
      <div className="flex min-w-[220px] flex-1 items-center gap-2">
        <select aria-label={`Column for ${title}`} value={value} onChange={(e) => onChange(Number(e.target.value))} className={`h-10 flex-1 rounded-md border bg-white px-2.5 text-[14px] ${value >= 0 ? "border-gray-900" : "border-gray-400 text-gray-600"}`}>{options}</select>
        {value >= 0 ? <Tick /> : <span className="w-[22px] shrink-0" />}
      </div>
    </div>
  )
}

export default function ImportStatement() {
  const navigate = useNavigate()
  const toast = useToast()
  const acct = useAccount()
  const businessId = acct.businessId
  const canImport = CAN_IMPORT_ROLES.includes(acct.role)
  const { accounts: chart } = useChart(businessId)
  const fileInput = useRef<HTMLInputElement>(null)

  const [step, setStep] = useState<Step>("upload")
  const [manualAccounts, setManualAccounts] = useState<ManualAccount[]>([])
  const [choice, setChoice] = useState<string>("new")
  const [institution, setInstitution] = useState("TD Canada Trust")
  const [name, setName] = useState("")
  const [mask, setMask] = useState("")
  const [ledgerId, setLedgerId] = useState("")
  const [kind, setKind] = useState<StatementKind>("bank")

  const [fileName, setFileName] = useState("")
  const [grid, setGrid] = useState<string[][]>([])
  const [sheets, setSheets] = useState<{ name: string; grid: string[][]; found: number }[]>([])
  const [sheetIndex, setSheetIndex] = useState(0)
  const [layout, setLayout] = useState<CleanLayout | null>(null)
  const [remember, setRemember] = useState(true)
  const [result, setResult] = useState<CleanResult | null>(null)
  const [fixes, setFixes] = useState<Record<number, string>>({})
  const [acknowledged, setAcknowledged] = useState(false)

  const [stage, setStage] = useState(0)
  const [quote, setQuote] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pdfNote, setPdfNote] = useState<string | null>(null)
  const [readStage, setReadStage] = useState(0)
  const [stale, setStale] = useState(false)
  const [dupe, setDupe] = useState<string | null>(null)
  const fileRef = useRef<File | null>(null)
  const [reader, setReader] = useState<{ source: "klara" | "rules"; confidence: AiConfidence | null; note: string; tried: boolean } | null>(null)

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

  // Rotating calm lines while Klara prepares the file.
  useEffect(() => {
    if (step !== "preparing") return
    const t = window.setInterval(() => setQuote((q) => (q + 1) % QUOTES.length), 4500)
    return () => window.clearInterval(t)
  }, [step])

  // Short progress lines while Klara reads the layout, so the wait never looks frozen.
  useEffect(() => {
    if (step !== "reading") return
    setReadStage(0)
    const t = window.setInterval(() => setReadStage((n) => Math.min(n + 1, READ_STAGES.length - 1)), import.meta.env.MODE === "test" ? 10 : 1300)
    return () => window.clearInterval(t)
  }, [step])

  async function onFile(file: File | undefined) {
    setError(null)
    if (!file) return
    if (!canImport) return
    if (choice === "new" && !name.trim()) {
      setError("First give the account a name, like TD Chequing, then choose your file.")
      if (fileInput.current) fileInput.current.value = ""
      return
    }
    fileRef.current = file
    setStale(false)
    try {
      const { readStatementSheets } = await import("../../lib/statementFile")
      const read = await readStatementSheets(file)
      // Count what each sheet would import, and open the one with the most transactions.
      const scored = read.map((sh) => ({ ...sh, found: cleanStatement(sh.grid, guessCleanLayout(sh.grid, kind)).transactions.length }))
      let best = 0
      scored.forEach((sh, i) => {
        if (sh.found > scored[best].found) best = i
      })
      const rows = scored[best].grid
      let guessed = guessCleanLayout(rows, kind)
      let saved: SavedMapping | null = null
      if (choice !== "new") {
        const { data } = await supabase.from("bank_import_mappings").select("mapping").eq("bank_account_id", choice).maybeSingle()
        saved = (data?.mapping as SavedMapping | undefined) || null
        guessed = applySavedMapping(guessed, rows, saved)
      }
      setSheets(scored)
      setSheetIndex(best)
      setFileName(file.name)
      setGrid(rows)
      setResult(null)
      setFixes({})
      setAcknowledged(false)
      if (saved) {
        // This account has been imported before: its saved mapping is used, no reading needed.
        setLayout(guessed)
        setReader(null)
        setStep("map")
        return
      }
      setLayout(guessed)
      setReader(null)
      setStep("reading")
      const { requestStructure, chooseStructure } = await import("../../lib/statementAi")
      const invoke = (supabase as unknown as { functions?: { invoke: (n: string, o: { body: unknown }) => Promise<{ data: unknown; error: unknown }> } }).functions?.invoke
      const ai = await requestStructure(invoke ? invoke.bind((supabase as unknown as { functions: object }).functions) : undefined, {
        businessId: businessId || "",
        sheetName: scored[best].name,
        kind,
        grid: rows,
      })
      const picked = chooseStructure(rows, kind, ai)
      setLayout(picked.layout)
      setReader({ source: picked.source, confidence: picked.confidence, note: picked.note, tried: true })
      setStep(picked.source === "klara" ? "found" : "map")
    } catch (e) {
      const err = e as { kind?: string; message?: string }
      setStep("upload")
      if (err.kind === "pdf") setPdfNote(err.message || "")
      else setError(err.message || "We could not read that file.")
    } finally {
      if (fileInput.current) fileInput.current.value = ""
    }
  }

  function chooseSheet(i: number) {
    const sh = sheets[i]
    if (!sh) return
    setSheetIndex(i)
    setGrid(sh.grid)
    setLayout(guessCleanLayout(sh.grid, kind))
    setReader(null)
    setResult(null)
    setFixes({})
  }

  function changeKind(next: StatementKind) {
    setKind(next)
    setLayout((l) => (l ? { ...l, kind: next, positiveIsOut: next === "card" } : l))
  }

  function update(patch: Partial<CleanLayout>) {
    setLayout((l) => (l ? { ...l, ...patch } : l))
  }

  // The live preview while mapping: the same cleaner, run on the current choices.
  const preview = useMemo(() => (layout && (step === "map" || step === "found") ? cleanStatement(grid, layout) : null), [grid, layout, step])

  const width = Math.max(...grid.slice(0, 60).map((r) => r.length), 0)
  const headRow = layout && layout.headerRow >= 0 ? grid[layout.headerRow] || [] : []
  const sampleRow = layout ? grid[layout.headerRow + 1] || [] : []
  function colText(i: number) {
    const h = (headRow[i] ?? "").trim()
    const sample = (sampleRow[i] ?? "").trim().slice(0, 22)
    const base = h || `Column ${String.fromCharCode(65 + (i % 26))}`
    return sample && !h ? `${base} (${sample})` : base
  }
  const colOptions = (
    <>
      <option value={-1}>No Match</option>
      {Array.from({ length: width }, (_, i) => (
        <option key={i} value={i}>{colText(i)}</option>
      ))}
    </>
  )

  function foundCol(i: number) {
    if (i < 0) return "Not used"
    const h = (headRow[i] ?? "").trim()
    return h ? `${h} (column ${i + 1})` : `Column ${i + 1}`
  }

  // A file was already read and the person came back to this screen: show it as ready, with a way forward.
  const fileReady = grid.length > 0 && !!layout && !!fileName

  function continueWithFile() {
    setError(null)
    if (choice === "new" && !name.trim()) {
      setError("First give the account a name, like TD Chequing, then continue.")
      return
    }
    if (stale && fileRef.current) {
      // The account changed after the file was read: read it again, so the saved mapping for that account is used.
      void onFile(fileRef.current)
      return
    }
    setStep(reader?.source === "klara" ? "found" : "map")
  }

  const mappedAmount = layout ? layout.outCol >= 0 || layout.inCol >= 0 || layout.amountCol >= 0 : false
  const canContinue = !!layout && layout.dateCol >= 0 && layout.descCol >= 0 && mappedAmount

  async function prepare() {
    if (!layout) return
    setError(null)
    setStep("preparing")
    setStage(0)
    await sleep(600)
    setStage(1)
    const cleaned = cleanStatement(grid, layout)
    await sleep(700)
    setStage(2)
    await sleep(700)
    setStage(3)
    await sleep(600)
    setStage(4)
    await sleep(400)
    setResult(cleaned)
      setEdits({})
      setEditing(null)
      setRowSearch("")
      setRowsShown(200)
    setAcknowledged(false)
    setFixes({})
    setStep("review")
  }

  const baseSet = useMemo(() => (result && layout ? withFixedRows(result, fixes, layout.kind) : null), [result, fixes, layout])
  const [edits, setEdits] = useState<Record<number, RowEdit>>({})
  const [editing, setEditing] = useState<number | null>(null)
  const [rowSearch, setRowSearch] = useState("")
  const [rowsShown, setRowsShown] = useState(200)
  const finalSet = useMemo(() => {
    if (!baseSet || !layout || !result) return null
    if (Object.keys(edits).length === 0) return baseSet
    const txs = baseSet.transactions.map((t) => {
      const e = edits[t.row]
      if (!e) return t
      const date = e.date !== undefined && editDateOk(e.date) ? e.date : t.date
      const description = e.description !== undefined && e.description.trim() !== "" ? e.description.trim() : t.description
      const parsed = e.amount !== undefined ? editAmount(e.amount) : null
      const amount = parsed !== null ? parsed : t.amount
      const cents = Math.round(Math.abs(amount) * 100)
      return { ...t, date, description, amount, in: amount > 0 ? cents : 0, out: amount < 0 ? cents : 0 }
    })
    return { transactions: txs, proof: computeProof(txs, layout.kind, result.statedOpening, result.statedClosing) }
  }, [baseSet, edits, layout, result])

  function setEdit(row: number, patch: RowEdit) {
    setEdits((prev) => ({ ...prev, [row]: { ...prev[row], ...patch } }))
  }
  function resetEdit(row: number) {
    setEdits((prev) => {
      const next = { ...prev }
      delete next[row]
      return next
    })
  }
  const importedRows = useMemo(() => finalSet?.transactions ?? NO_ROWS, [finalSet])
  const proof = finalSet?.proof
  const setAsideShown = useMemo(() => {
    if (!result) return []
    const used = new Set(importedRows.map((t) => t.row))
    return result.setAside.filter((s) => !used.has(s.row))
  }, [result, importedRows])
  const needLook = setAsideShown.filter((s) => s.needsLook)
  const needsAck = proof?.status === "failed" && !acknowledged
  const hasBadEdit = Object.values(edits).some(editHasProblem)
  const changes = useMemo(() => {
    if (!baseSet || !finalSet) return []
    return finalSet.transactions.flatMap((t, i) => {
      const b = baseSet.transactions[i]
      return b.date !== t.date || b.description !== t.description || b.amount !== t.amount
        ? [{ row: t.row, from: { date: b.date, description: b.description, amount: b.amount }, to: { date: t.date, description: t.description, amount: t.amount } }]
        : []
    })
  }, [baseSet, finalSet])
  const changedRows = useMemo(() => new Set(changes.map((c) => c.row)), [changes])
  const listRows = useMemo(() => {
    const q = rowSearch.trim().toLowerCase()
    if (!q) return importedRows
    return importedRows.filter((t) => t.description.toLowerCase().includes(q) || t.date.includes(q) || String(t.row) === q || Math.abs(t.amount).toFixed(2).includes(q))
  }, [importedRows, rowSearch])

  async function downloadCleaned() {
    if (!result || !layout) return
    try {
      const { buildCleanedWorkbook, cleanedFileName } = await import("../../lib/statementWorkbook")
      const acctName = choice === "new" ? name || "New account" : manualAccounts.find((a) => a.id === choice)?.name || "Account"
      const blob = await buildCleanedWorkbook(result, importedRows, grid, { fileName: sheets.length > 1 ? `${fileName} (sheet ${sheets[sheetIndex]?.name})` : fileName, accountName: acctName, kindLabel: kind === "card" ? "Credit card" : "Bank account" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = cleanedFileName(fileName)
      a.click()
      URL.revokeObjectURL(url)
      toast({ title: "Cleaned Excel downloaded", body: "It has four sheets: Summary, Transactions, Not imported and Original. Your original rows are untouched." })
    } catch {
      toast({ tone: "error", title: "Could not build the Excel file", body: "Please try again." })
    }
  }

  async function runImport(force = false) {
    if (!businessId || !result || !layout || importedRows.length === 0) return
    const file = fileRef.current
    if (!file) {
      setError("Please choose your file again, then import.")
      return
    }
    setBusy(true)
    setError(null)
    setDupe(null)

    // The fingerprint of the exact file. The same file imported twice is caught before anything is saved.
    let fingerprint = ""
    try {
      fingerprint = await sha256Hex(file)
    } catch {
      setError("Could not read the file's fingerprint. Please choose the file again.")
      setBusy(false)
      return
    }
    if (!force) {
      const { data: same } = await supabase
        .from("bank_import_batches")
        .select("created_at")
        .eq("business_id", businessId)
        .eq("file_sha256", fingerprint)
        .eq("status", "complete")
        .order("created_at", { ascending: false })
        .limit(1)
      const first = Array.isArray(same) ? same[0] : null
      if (first?.created_at) {
        setDupe(new Date(first.created_at as string).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" }))
        setBusy(false)
        return
      }
    }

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

    // 1. Open the import: the record, its set-aside rows and the place for the original file.
    const started = await supabase.rpc("start_bank_import", {
      p_bank_account_id: accountId,
      p_file: {
        file_name: file.name,
        sheet_name: sheets[sheetIndex]?.name || null,
        file_size: file.size,
        file_sha256: fingerprint,
        kind,
        total_rows: result.totalRows,
        expected_count: importedRows.length,
        proof,
        layout,
        reader_source: reader?.source || null,
        reader_confidence: reader?.confidence || null,
      },
      p_set_aside: setAsidePayload(result, importedRows),
    })
    const batch = started.data as { batch_id?: string; storage_path?: string } | null
    if (started.error || !batch?.batch_id || !batch.storage_path) {
      const msg = started.error?.message || "Could not start the import."
      setError(msg)
      toast({ tone: "error", title: "The import did not start", body: msg })
      setBusy(false)
      await loadAccounts()
      return
    }

    // 2. Keep the original file, exactly as it was uploaded.
    const up = await supabase.storage.from(STATEMENT_BUCKET).upload(batch.storage_path, file, { contentType: mimeFor(file.name), upsert: false })
    if (up.error) {
      setError(`Your original file could not be saved, so nothing was imported. ${up.error.message}`)
      toast({ tone: "error", title: "Could not save your original file", body: "Nothing was imported. Please try again." })
      setBusy(false)
      await loadAccounts()
      return
    }

    // 3. Import the rows. Each remembers its row in the file.
    let inserted = 0
    let skipped = 0
    for (let i = 0; i < importedRows.length; i += CHUNK) {
      const slice = importedRows.slice(i, i + CHUNK).map((r) => ({ date: r.date, description: r.description, amount: r.amount, row: r.row }))
      const { data, error: importError } = await supabase.rpc("import_bank_rows", { p_bank_account_id: accountId, p_rows: slice, p_batch_id: batch.batch_id })
      if (importError) {
        setError(`${importError.message}${inserted > 0 ? ` (${inserted} rows were already imported; importing again is safe.)` : ""}`)
        toast({ tone: "error", title: "The import stopped", body: importError.message })
        setBusy(false)
        await loadAccounts()
        return
      }
      inserted += Number((data as { inserted?: number })?.inserted || 0)
      skipped += Number((data as { skipped?: number })?.skipped || 0)
    }

    // 4. Close the record. The counts are taken from the database.
    await supabase.rpc("complete_bank_import", { p_batch_id: batch.batch_id })
      if (changes.length > 0) {
        const logged = await supabase.rpc("record_import_edits", { p_batch_id: batch.batch_id, p_edits: changes })
        if (logged.error) toast({ tone: "warning", title: "Your edits were imported but not logged", body: logged.error.message })
      }

    if (remember) {
      const saved = toSavedMapping(layout, grid)
      if (saved) {
        await supabase.from("bank_import_mappings").upsert({ bank_account_id: accountId, business_id: businessId, mapping: saved, updated_at: new Date().toISOString() })
      }
    }
    setBusy(false)
    toast({
      tone: skipped > 0 ? "warning" : "success",
      title: `${inserted} transaction${inserted === 1 ? "" : "s"} imported`,
      body:
        (skipped > 0 ? `${skipped} ${skipped === 1 ? "was" : "were"} already here, so nothing was doubled. ` : "") +
        "Your original file and this record are saved in Import history.",
    })
    navigate(`/banking/imports/${batch.batch_id}?done=1`)
  }

  function sampleFile(kindName: StatementKind) {
    downloadText(kindName === "card" ? "tractbook-sample-credit-card-statement.csv" : "tractbook-sample-bank-statement.csv", kindName === "card" ? SAMPLE_CARD_CSV : SAMPLE_BANK_CSV)
  }

  const headerRowChoices = Array.from({ length: Math.min(grid.length, 30) }, (_, i) => i)

  return (
    <div className="px-6 py-6 md:p-0">
      <div className="max-w-5xl">
        <button type="button" onClick={() => navigate("/banking")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="mb-5 flex items-center justify-between gap-3">
          <h1 className="text-[26px]">Import transactions</h1>
          <button type="button" onClick={() => navigate("/account/feedback")} className="h-9 rounded-lg border border-brand-blue bg-white px-5 text-[13px] font-semibold text-brand-blue">Feedback</button>
        </div>

        {!canImport && !acct.loading && <p className="mb-4 text-sm text-gray-500">Only the business owner can import transactions.</p>}
        {error && <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>}

        {step !== "preparing" && <Stepper step={step} />}

        {/* ---------- 1. Upload ---------- */}
        {step === "upload" && (
          <>
            <h2 className="mb-3 text-[20px] font-bold">First time importing a statement?</h2>
            <ul className="mb-7 flex max-w-3xl list-disc flex-col gap-2 pl-6 text-[16px] leading-6">
              <li>All transactions for one account must be in one file</li>
              <li>The top row of your file must contain a heading for each column</li>
              <li>Date, Description and an amount are required (Money out and Money in, or one Amount column)</li>
              <li>Have a PDF? Download the CSV or Excel version from your online banking, or convert the PDF to Excel first</li>
            </ul>
            <div className="grid max-w-4xl grid-cols-1 gap-4 md:grid-cols-2">
              <section className="flex flex-col justify-center gap-3 rounded-xl border border-[#9aa6cf] p-6">
                <div className="flex items-center gap-3">
                  <div className={`flex h-11 flex-1 items-center gap-2 truncate rounded-lg border bg-white px-3.5 text-[14px] ${fileReady ? "border-[#3DAE49] text-gray-900" : "border-[#d5dbf0] text-gray-500"}`} aria-live="polite">
                    {fileReady && <Tick />}
                    <span className="truncate">{fileName || "No file chosen"}</span>
                  </div>
                  <button type="button" disabled={!canImport} onClick={() => fileInput.current?.click()} className={outlineBtn}>{fileReady ? "Change file" : "Browse"}</button>
                  <input ref={fileInput} type="file" accept=".csv,.txt,.xlsx,.xls,.pdf,text/csv" aria-label="Statement file" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
                </div>
                <div className="text-[13px] text-gray-600">Excel (.xlsx) or CSV, up to 10 MB</div>
                {fileReady && (
                  <div className="flex flex-col gap-2">
                    <p className="text-[13px] text-gray-600">Your file is ready. Nothing has been saved yet.</p>
                    <button type="button" onClick={continueWithFile} className={`${primaryBtn} self-start`}>Continue</button>
                  </div>
                )}
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-[14px] font-semibold">
                  <button type="button" onClick={() => sampleFile("bank")} className="text-brand-blue hover:underline">Download a sample bank file</button>
                  <button type="button" onClick={() => sampleFile("card")} className="text-brand-blue hover:underline">Download a sample credit card file</button>
                </div>
              </section>
              <section className="rounded-xl border border-[#9aa6cf] p-6">
                <label className={label} htmlFor="acct-choice">Which account is this?</label>
                <select id="acct-choice" value={choice} onChange={(e) => { setChoice(e.target.value); if (fileReady) setStale(true) }} className={`${input} mb-3`}>
                  {manualAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.name || "Account"}{a.mask ? ` (ending ${a.mask})` : ""}</option>
                  ))}
                  <option value="new">+ New account</option>
                </select>
                {choice === "new" && (
                  <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                          <option key={a.id} value={a.id}>{a.code} {a.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
                <div className={label}>Statement type</div>
                <div className="flex gap-2">
                  {(["bank", "card"] as const).map((k) => (
                    <button key={k} type="button" aria-pressed={kind === k} onClick={() => changeKind(k)} className={`h-10 rounded-full px-5 text-[14px] font-semibold ${kind === k ? "bg-brand-blue text-white" : "border border-[#9aa6cf] bg-white"}`}>
                      {k === "bank" ? "Bank account" : "Credit card"}
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-[13px] leading-5 text-gray-600">Credit cards show charges as money out and payments as money in. We flip the signs for you.</p>
              </section>
            </div>
          </>
        )}

        {/* ---------- 2. Map data ---------- */}
        {step === "map" && layout && (
          <>
            <h2 className="mb-1 text-[18px] font-bold">Map your fields to Tractbook fields</h2>
            <p className="mb-4 text-[14px] text-gray-600">
              {fileName}{sheets.length > 1 ? `, sheet "${sheets[sheetIndex]?.name}"` : ""}. We matched the columns we could. Check them, then continue. Nothing is saved yet.
            </p>
            {reader?.tried && reader.source === "rules" && (
              <p className="mb-4 rounded-lg bg-[#f4f6ff] px-3 py-2 text-[13px] text-[#1b2a5c]">{reader.note || "Klara could not read this layout today, so we matched the columns with our standard rules. Please check them."}</p>
            )}
            <div className="flex flex-wrap items-start gap-6">
              <section className="min-w-0 flex-1 basis-[520px] border border-[#c9d2f0] bg-[#f8f9ff] lg:max-w-[680px]">
                <div className="flex px-5 py-3.5 text-[12px] font-bold tracking-wider text-gray-600"><span className="flex-1">TRACTBOOK FIELD</span><span className="flex-1">YOUR FIELD</span></div>
                {sheets.length > 1 && (
                  <div className="flex flex-wrap items-center gap-3 border-t border-[#c9d2f0] px-5 py-3.5">
                    <div className="min-w-[160px] flex-1">
                      <div className="text-[15px] font-medium">Sheet</div>
                      <div className="mt-0.5 text-[12px] text-gray-500">Your workbook has {sheets.length} sheets. Import one sheet at a time</div>
                    </div>
                    <div className="flex min-w-[220px] flex-1 items-center gap-2">
                      <select aria-label="Sheet" value={sheetIndex} onChange={(e) => chooseSheet(Number(e.target.value))} className="h-10 flex-1 rounded-md border border-gray-900 bg-white px-2.5 text-[14px]">
                        {sheets.map((sh, i) => (
                          <option key={sh.name} value={i}>{sh.name} ({sh.found} transaction{sh.found === 1 ? "" : "s"})</option>
                        ))}
                      </select>
                      <span className="w-[22px] shrink-0" />
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3 border-t border-[#c9d2f0] px-5 py-3.5">
                  <div className="min-w-[160px] flex-1">
                    <div className="text-[15px] font-medium">Header row</div>
                    <div className="mt-0.5 text-[12px] text-gray-500">Found automatically. Rows above it are set aside</div>
                  </div>
                  <div className="flex min-w-[220px] flex-1 items-center gap-2">
                    <select aria-label="Header row" value={layout.headerRow} onChange={(e) => update({ headerRow: Number(e.target.value) })} className="h-10 flex-1 rounded-md border border-gray-900 bg-white px-2.5 text-[14px]">
                      <option value={-1}>My file has no headings</option>
                      {headerRowChoices.map((i) => (
                        <option key={i} value={i}>Row {i + 1}</option>
                      ))}
                    </select>
                    <span className="w-[22px] shrink-0" />
                  </div>
                </div>
                <FieldRow options={colOptions} title="Date" required value={layout.dateCol} onChange={(v) => update({ dateCol: v })} />
                <FieldRow options={colOptions} title="Description" required hint="Copied exactly as written" value={layout.descCol} onChange={(v) => update({ descCol: v })} />
                <FieldRow options={colOptions} title="Money out" required hint="Withdrawals or debits (charges on a card)" value={layout.outCol} onChange={(v) => update({ outCol: v })} />
                <FieldRow options={colOptions} title="Money in" required hint="Deposits or credits (payments on a card)" value={layout.inCol} onChange={(v) => update({ inCol: v })} />
                <FieldRow options={colOptions} title="Amount" hint="Use instead of Money out and Money in if your file has one signed column" value={layout.amountCol} onChange={(v) => update({ amountCol: v })} />
                {layout.amountCol >= 0 && (
                  <>
                    <FieldRow options={colOptions} title="Dr/Cr marker" hint="Only if a separate column says Dr or Cr" value={layout.markerCol} onChange={(v) => update({ markerCol: v })} />
                    {layout.markerCol < 0 && (
                      <label className="flex items-center gap-2 border-t border-[#c9d2f0] px-5 py-3 text-[14px]">
                        <input type="checkbox" checked={layout.positiveIsOut} onChange={(e) => update({ positiveIsOut: e.target.checked })} />
                        Positive numbers are money out (common for credit cards)
                      </label>
                    )}
                  </>
                )}
                <FieldRow options={colOptions} title="Balance" hint="Lets us prove the totals add up" value={layout.balanceCol} onChange={(v) => update({ balanceCol: v })} />
                <FieldRow options={colOptions} title="Opening balance" hint="If your file states it in a column" value={layout.openingCol} onChange={(v) => update({ openingCol: v })} />
                <FieldRow options={colOptions} title="Closing balance" hint="If your file states it in a column" value={layout.closingCol} onChange={(v) => update({ closingCol: v })} />
                <FieldRow options={colOptions} title="Cheque or reference no." value={layout.refCol} onChange={(v) => update({ refCol: v })} />
                <div className="flex flex-wrap items-center gap-3 border-t border-[#c9d2f0] px-5 py-3.5">
                  <div className="min-w-[160px] flex-1 text-[15px] font-medium">Date format</div>
                  <div className="flex min-w-[220px] flex-1 items-center gap-2">
                    <select aria-label="Date format" value={layout.dateFormat} onChange={(e) => update({ dateFormat: e.target.value as CleanLayout["dateFormat"] })} className="h-10 flex-1 rounded-md border border-gray-900 bg-white px-2.5 text-[14px]">
                      <option value="mdy">Month / Day / Year</option>
                      <option value="dmy">Day / Month / Year</option>
                      <option value="ymd">Year-Month-Day</option>
                    </select>
                    <span className="w-[22px] shrink-0" />
                  </div>
                </div>
              </section>

              <section className={`${box} min-w-0 flex-1 basis-[360px] p-5`}>
                <h3 className="mb-1 text-[16px] font-bold">Preview</h3>
                <p className="mb-3 text-[13px] text-gray-500">The first rows as Tractbook will read them.</p>
                {preview && preview.transactions.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[360px] text-[13px]">
                      <thead>
                        <tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">
                          <th className="p-1.5">Row</th><th className="p-1.5">Date</th><th className="p-1.5">Description</th><th className="p-1.5 text-right">Out</th><th className="p-1.5 text-right">In</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.transactions.slice(0, 6).map((t) => (
                          <tr key={t.row} className="border-t border-[#e2e8f7]">
                            <td className="p-1.5 text-gray-500">{t.row}</td>
                            <td className="whitespace-nowrap p-1.5">{t.date}</td>
                            <td className="p-1.5">{t.description}</td>
                            <td className="p-1.5 text-right">{t.out > 0 ? (t.out / 100).toFixed(2) : ""}</td>
                            <td className="p-1.5 text-right font-semibold text-[#25692A]">{t.in > 0 ? (t.in / 100).toFixed(2) : ""}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-[13px] text-gray-600">Nothing reads as a transaction yet. Match Date, Description and an amount column and the rows will appear here.</p>
                )}
              </section>
            </div>

            <div className="mt-7 flex max-w-[680px] flex-wrap items-center justify-between gap-4">
              <label className="flex items-center gap-2.5 text-[14px]">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-[18px] w-[18px]" />
                Remember this mapping for this account
              </label>
              <div className="flex gap-3">
                <button type="button" onClick={() => setStep("upload")} className={outlineBtn}>Back</button>
                <button type="button" disabled={!canContinue} onClick={prepare} className={primaryBtn}>Continue</button>
              </div>
            </div>
            {!canContinue && <p className="mt-2 text-[13px] text-gray-600">Match Date, Description and an amount (Money out and Money in, or Amount) to continue.</p>}
          </>
        )}

        {/* ---------- Klara is reading the layout ---------- */}
        {step === "reading" && (
          <section aria-live="polite" className="mx-auto mt-4 max-w-[560px] rounded-3xl border border-[#e2e8f7] bg-white px-7 py-10 text-center">
            <div aria-hidden="true" className="mx-auto mb-5 flex h-[64px] w-[64px] items-center justify-center rounded-full bg-gradient-to-br from-brand-blue to-[#3DAE49] text-[28px] font-bold text-white motion-safe:animate-pulse">K</div>
            <h2 className="mb-2 text-[22px] font-bold">Klara is reading your file</h2>
            <p className="mb-6 text-[15px] text-gray-600">{fileName}. Only the layout is looked at, never your totals. Long account numbers are hidden first.</p>
            <ul className="mx-auto flex max-w-[320px] flex-col gap-3 text-left text-[15px]">
              {READ_STAGES.map((t, i) => (
                <li key={t} className={`flex items-center gap-3 ${i > readStage ? "text-gray-500" : "text-gray-900"} ${i === readStage ? "font-bold" : ""}`}>
                  {i < readStage ? <Tick /> : i === readStage ? (
                    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0 motion-safe:animate-spin"><circle cx="12" cy="12" r="9" fill="none" stroke="#c9d2f0" strokeWidth="3" /><path d="M12 3a9 9 0 019 9" fill="none" stroke="#0D44DA" strokeWidth="3" strokeLinecap="round" /></svg>
                  ) : <span aria-hidden="true" className="h-[22px] w-[22px] shrink-0 rounded-full border-2 border-[#c9d2f0]" />}
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* ---------- Here is what Klara found ---------- */}
        {step === "found" && layout && preview && (
          <>
            <h2 className="mb-1 text-[20px] font-bold">Here is what Klara found</h2>
            <p className="mb-5 max-w-3xl text-[14px] text-gray-600">
              {fileName}{sheets.length > 1 ? `, sheet "${sheets[sheetIndex]?.name}"` : ""}. Check that this matches your file. You can change anything on the next screen. Nothing is saved yet.
            </p>
            <div className="flex flex-wrap items-start gap-6">
              <section className={`${box} min-w-0 flex-1 basis-[420px] p-5 lg:max-w-[560px]`}>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 className="text-[16px] font-bold">Your columns</h3>
                  {reader?.confidence && (
                    <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${reader.confidence === "high" ? "bg-[#e6f4e8] text-[#1f6b2a]" : reader.confidence === "medium" ? "bg-[#fff4d6] text-[#7a5600]" : "bg-[#fde8e6] text-[#8a1c14]"}`}>
                      {reader.confidence === "high" ? "Klara is sure" : reader.confidence === "medium" ? "Klara is fairly sure" : "Klara is not sure"}
                    </span>
                  )}
                </div>
                <dl className="flex flex-col text-[14px]">
                  {[
                    ["Headings", layout.headerRow >= 0 ? `Row ${layout.headerRow + 1}` : "None, your file has no headings"],
                    ["Date", foundCol(layout.dateCol)],
                    ["Description", foundCol(layout.descCol)],
                    ["Money out", foundCol(layout.outCol)],
                    ["Money in", foundCol(layout.inCol)],
                    ["Amount", foundCol(layout.amountCol)],
                    ["Balance", foundCol(layout.balanceCol)],
                  ]
                    .filter(([k, v]) => !(v === "Not used" && (k === "Money out" || k === "Money in" || k === "Amount")))
                    .map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-4 border-t border-[#eee] py-2 first:border-t-0">
                        <dt className="text-gray-600">{k}</dt>
                        <dd className="text-right font-medium">{v}</dd>
                      </div>
                    ))}
                </dl>
                {reader?.note && <p className="mt-3 rounded-lg bg-[#f4f6ff] px-3 py-2 text-[13px] text-[#1b2a5c]">{reader.note}</p>}
              </section>
              <section className={`${box} min-w-0 flex-1 basis-[300px] p-5 lg:max-w-[360px]`}>
                <h3 className="mb-3 text-[16px] font-bold">What this gives you</h3>
                <ul className="flex flex-col gap-2 text-[14px]">
                  <li><span className="font-bold">{preview.transactions.length}</span> transaction{preview.transactions.length === 1 ? "" : "s"} ready</li>
                  <li><span className="font-bold">{preview.setAside.filter((x) => !x.needsLook).length}</span> row{preview.setAside.filter((x) => !x.needsLook).length === 1 ? "" : "s"} set aside (headings, totals, blanks)</li>
                  <li><span className="font-bold">{preview.setAside.filter((x) => x.needsLook).length}</span> row{preview.setAside.filter((x) => x.needsLook).length === 1 ? "" : "s"} for you to look at</li>
                  <li className="text-gray-600">{preview.totalRows} rows in your file</li>
                </ul>
                <h4 className="mb-2 mt-4 text-[13px] font-bold tracking-wider text-gray-600">FIRST TRANSACTIONS</h4>
                <ul className="flex flex-col gap-1.5 text-[13px]">
                  {preview.transactions.slice(0, 4).map((t) => (
                    <li key={t.row} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate">{t.date} {t.description}</span>
                      <span className="shrink-0 font-medium">{t.in ? `+${money(t.in / 100)}` : `-${money(t.out / 100)}`}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
            <div className="mt-6 flex gap-3">
              <button type="button" onClick={() => setStep("upload")} className={outlineBtn}>Back</button>
              <button type="button" onClick={() => setStep("map")} className={primaryBtn}>Looks right, continue</button>
            </div>
          </>
        )}

        {/* ---------- Klara is preparing ---------- */}
        {step === "preparing" && (
          <section aria-live="polite" className="mx-auto mt-6 max-w-[620px] rounded-3xl border border-[#e2e8f7] bg-white px-7 py-10 text-center sm:px-12">
            <div aria-hidden="true" className="mx-auto mb-5 flex h-[72px] w-[72px] items-center justify-center rounded-full bg-gradient-to-br from-brand-blue to-[#3DAE49] text-[32px] font-bold text-white">K</div>
            <h2 className="mb-2 text-[26px] font-bold">Klara is preparing your file</h2>
            <p className="mb-7 text-[15px] text-gray-600">{fileName}. Sit back for a moment. This usually takes a few seconds.</p>
            <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(((stage + 0.5) / STAGES.length) * 100)} aria-label="Preparing your file" className="mb-7 h-2.5 overflow-hidden rounded-full bg-[#e3e8f7]">
              <div className="h-full rounded-full bg-gradient-to-r from-brand-blue to-[#3DAE49] transition-all duration-500" style={{ width: `${Math.round(((stage + 0.5) / STAGES.length) * 100)}%` }} />
            </div>
            <ul className="mb-8 flex flex-col gap-3.5 text-left text-[16px]">
              {STAGES.map((s, i) => (
                <li key={s} className={`flex items-center gap-3.5 ${i > stage ? "text-gray-500" : "text-gray-900"} ${i === stage ? "font-bold" : ""}`}>
                  {i < stage || (stage === STAGES.length - 1 && i === stage) ? <Tick /> : i === stage ? (
                    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0 motion-safe:animate-spin"><circle cx="12" cy="12" r="9" fill="none" stroke="#c9d2f0" strokeWidth="3" /><path d="M12 3a9 9 0 019 9" fill="none" stroke="#0D44DA" strokeWidth="3" strokeLinecap="round" /></svg>
                  ) : <span aria-hidden="true" className="h-[22px] w-[22px] shrink-0 rounded-full border-2 border-[#c9d2f0]" />}
                  <span>{i === 1 ? `Cleaning ${grid.length} rows` : s}</span>
                </li>
              ))}
            </ul>
            <div className="flex min-h-[84px] flex-col items-center justify-center gap-3 rounded-2xl bg-[#f4f6ff] px-6 py-5">
              <p className="text-[17px] italic leading-6 text-[#1b2a5c]">{QUOTES[quote]}</p>
              <div className="flex gap-1.5" aria-hidden="true">
                {QUOTES.map((_, i) => <span key={i} className={`h-2 w-2 rounded-full ${i === quote ? "bg-brand-blue" : "bg-[#c9d2f0]"}`} />)}
              </div>
            </div>
            <p className="mt-5 text-[13px] text-gray-500">Please keep this page open. Nothing is saved until you review it.</p>
          </section>
        )}

        {/* ---------- 3. Review and import ---------- */}
        {step === "review" && result && layout && proof && (
          <>
            <h2 className="mb-1 text-[22px] font-bold">Review before importing</h2>
            <p className="mb-6 max-w-3xl text-[14px] text-gray-600">Descriptions are copied exactly as they appear in your file, unless you edit a row below. Anything Klara was unsure about is set aside below, so you decide.</p>

            <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className={`${box} p-5`}><div className="text-[14px] text-gray-600">Rows in your file</div><div className="mt-1 text-[34px] font-bold">{result.totalRows}</div></div>
              <div className="rounded-2xl border border-[#bfe3ba] bg-[#e8f5e6] p-5"><div className="text-[14px] text-[#25692A]">Ready to import</div><div className="mt-1 text-[34px] font-bold text-[#1e5a22]">{importedRows.length}</div></div>
              <div className="rounded-2xl border border-[#f0d98a] bg-[#fff6dc] p-5"><div className="text-[14px] text-[#7a5200]">Set aside</div><div className="mt-1 text-[34px] font-bold text-[#6b4600]">{setAsideShown.length}</div></div>
            </div>
            <p className="mb-5 text-[13px] text-gray-500">{importedRows.length} imported + {setAsideShown.length} set aside = {result.totalRows} rows in your file. Every row is accounted for.</p>

            <section className={`${box} mb-5 flex items-start gap-4 p-5 ${proof.status === "failed" ? "border-[#e6b8b5] bg-[#fff6f5]" : ""}`}>
              {proof.status === "passed" ? <Tick /> : (
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={proof.status === "failed" ? "#bb433e" : "#B07B00"} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0"><path d="M12 3l10 18H2L12 3z" /><path d="M12 10v5M12 18h.01" /></svg>
              )}
              <div className="min-w-0">
                <h3 className="mb-1 text-[18px] font-bold">{proof.status === "passed" ? "The balance check passed" : proof.status === "failed" ? "The balance check did not match" : "The balance was not checked"}</h3>
                {proof.status !== "unchecked" && proof.opening !== null && proof.closing !== null && (
                  <p className="mb-2 text-[15px] leading-6">
                    Opening balance <strong>{money(proof.opening)}</strong> {layout.kind === "card" ? "+ money out (charges)" : "+ money in"} <strong>{money(layout.kind === "card" ? proof.moneyOut : proof.moneyIn)}</strong> {"−"} {layout.kind === "card" ? "money in (payments)" : "money out"} <strong>{money(layout.kind === "card" ? proof.moneyIn : proof.moneyOut)}</strong> = <strong>{money(proof.expectedClosing ?? 0)}</strong>
                    {proof.status === "passed" ? ", which matches the closing balance in your file." : `, but your file says ${money(proof.closing)}.`}
                  </p>
                )}
                <p className="text-[14px] text-gray-700">{proof.message}</p>
                  {changes.length > 0 && <p className="mt-1 text-[13px] font-semibold text-[#7a5200]">{changes.length} row{changes.length === 1 ? "" : "s"} edited by you. The balance check above was re-run on your edited rows.</p>}
                {proof.badRows.length > 0 && <p className="mt-1 text-[13px] text-gray-600">First rows where the balance breaks: {proof.badRows.slice(0, 8).join(", ")}.</p>}
                <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-gray-500">
                  <span>Money in {money(proof.moneyIn)}</span><span>Money out {money(proof.moneyOut)}</span>
                  {result.from && <span>{result.from} to {result.to}</span>}
                </div>
                {proof.status === "failed" && (
                  <label className="mt-3 flex items-center gap-2 text-[14px] font-semibold">
                    <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
                    I checked this against the statement and want to import anyway
                  </label>
                )}
              </div>
            </section>

            <section className={`${box} mb-5 overflow-hidden`}>
              <div className="px-5 pb-2 pt-5">
                <h3 className="text-[18px] font-bold">{setAsideShown.length} row{setAsideShown.length === 1 ? "" : "s"} set aside</h3>
                <p className="text-[13px] text-gray-600">Most are headings and totals, not transactions. {needLook.length > 0 ? `${needLook.length} need${needLook.length === 1 ? "s" : ""} a look. ` : ""}Rows you do not include stay in the cleaned Excel file, on their own sheet.</p>
              </div>
              {setAsideShown.length > 0 && (
                <div className="max-h-[360px] overflow-auto">
                  <table className="w-full min-w-[640px] text-[13px]">
                    <thead>
                      <tr className="bg-[#f8f9ff] text-left text-[11px] uppercase tracking-wide text-gray-500">
                        <th className="py-2.5 pl-5 pr-3">Row</th><th className="px-3">Why it was set aside</th><th className="px-3">What your file says</th><th className="py-2.5 pl-3 pr-5">Include</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...needLook, ...setAsideShown.filter((s) => !s.needsLook)].map((s) => (
                        <tr key={s.row} className={`border-t border-[#e2e8f7] align-top ${s.needsLook ? "bg-[#fffbef]" : ""}`}>
                          <td className="py-3 pl-5 pr-3 font-semibold">{s.row}</td>
                          <td className="px-3 py-3">
                            {s.needsLook && <span className="mr-2 inline-block rounded-full bg-[#fff3d1] px-2.5 py-0.5 text-[12px] font-semibold text-[#7a5200]">Needs a look</span>}
                            {s.reason}
                          </td>
                          <td className="px-3 py-3 text-gray-600">{s.text || "(empty)"}</td>
                          <td className="py-3 pl-3 pr-5">
                            {s.fixableDate ? (
                              <label className="flex flex-col gap-1">
                                <span className="text-[12px] text-gray-500">Type the date to include</span>
                                <input value={fixes[s.row] || ""} onChange={(e) => setFixes((f) => ({ ...f, [s.row]: e.target.value.trim() }))} placeholder="YYYY-MM-DD" aria-label={`Date for row ${s.row}`} className={`h-9 w-36 rounded-md border px-2 text-[13px] ${fixes[s.row] && !parseDate(fixes[s.row], "ymd") ? "border-red-400" : "border-gray-300"}`} />
                              </label>
                            ) : s.needsLook ? (
                              <span className="text-gray-500">Fix it in your file and upload again</span>
                            ) : s.kind === "balance" ? (
                              <span className="text-gray-500">Used for the balance check</span>
                            ) : (
                              <span className="text-gray-500">Not a transaction</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className={`${box} mb-6 overflow-hidden`}>
              <div className="flex flex-wrap items-end justify-between gap-3 px-5 pb-2 pt-5">
                <div>
                  <h3 className="text-[18px] font-bold">Ready to import ({importedRows.length})</h3>
                  <p className="max-w-2xl text-[13px] text-gray-600">Every row is listed. Fix a date, description or amount before anything is saved. Your original file is kept exactly as uploaded, and every change is written to the audit log. In the amount, a minus sign means money out.</p>
                </div>
                <input value={rowSearch} onChange={(e) => { setRowSearch(e.target.value); setRowsShown(200) }} placeholder="Search rows" aria-label="Search rows" className="h-9 w-48 rounded-md border border-gray-300 px-3 text-[13px]" />
              </div>
              <div className="max-h-[520px] overflow-auto">
                <table className="w-full min-w-[820px] text-[13px]">
                  <thead className="sticky top-0 z-10 bg-[#f8f9ff]">
                    <tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">
                      <th className="py-2.5 pl-5 pr-3">Row</th><th className="px-3">Date</th><th className="px-3">Description</th><th className="px-3 text-right">Money out</th><th className="px-3 text-right">Money in</th><th className="px-3 text-right">Balance</th><th className="py-2.5 pl-3 pr-5 text-right">Edit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listRows.slice(0, rowsShown).map((t) => {
                      const e = edits[t.row]
                      const isEditing = editing === t.row
                      const changed = changedRows.has(t.row)
                      const inp = "h-9 rounded-md border px-2 text-[13px]"
                      return (
                        <tr key={t.row} className={`border-t border-[#e2e8f7] ${changed ? "bg-[#fffbef]" : ""}`}>
                          <td className="py-3 pl-5 pr-3 text-gray-500">{t.row}</td>
                          {isEditing ? (
                            <>
                              <td className="px-3 py-2"><input value={e?.date ?? t.date} onChange={(ev) => setEdit(t.row, { date: ev.target.value.trim() })} placeholder="YYYY-MM-DD" aria-label={`Date for row ${t.row}`} className={`${inp} w-32 ${e?.date !== undefined && !editDateOk(e.date) ? "border-red-400" : "border-gray-300"}`} /></td>
                              <td className="px-3 py-2"><input value={e?.description ?? t.description} onChange={(ev) => setEdit(t.row, { description: ev.target.value })} aria-label={`Description for row ${t.row}`} className={`${inp} w-full min-w-[200px] ${e?.description !== undefined && e.description.trim() === "" ? "border-red-400" : "border-gray-300"}`} /></td>
                              <td className="px-3 py-2" colSpan={2}><input value={e?.amount ?? t.amount.toFixed(2)} onChange={(ev) => setEdit(t.row, { amount: ev.target.value })} placeholder="-12.50" aria-label={`Amount for row ${t.row}`} className={`${inp} w-full min-w-[110px] text-right ${e?.amount !== undefined && editAmount(e.amount) === null ? "border-red-400" : "border-gray-300"}`} /></td>
                            </>
                          ) : (
                            <>
                              <td className="whitespace-nowrap px-3">{t.date}</td>
                              <td className="px-3">{t.description}{changed && <span className="ml-2 rounded-full bg-[#fff3d1] px-2 py-0.5 text-[11px] font-semibold text-[#7a5200]">edited</span>}</td>
                              <td className="px-3 text-right">{t.out > 0 ? (t.out / 100).toFixed(2) : ""}</td>
                              <td className="px-3 text-right font-semibold text-[#25692A]">{t.in > 0 ? (t.in / 100).toFixed(2) : ""}</td>
                            </>
                          )}
                          <td className="px-3 text-right">{t.balance === null ? "" : t.balance.toFixed(2)}</td>
                          <td className="whitespace-nowrap py-2 pl-3 pr-5 text-right">
                            {isEditing ? (
                              <button type="button" onClick={() => setEditing(null)} className="font-semibold text-[#25692A]">Done</button>
                            ) : (
                              <button type="button" disabled={busy} onClick={() => setEditing(t.row)} className="font-semibold text-[#25692A]">Edit</button>
                            )}
                            {(changed || e) && <button type="button" onClick={() => { resetEdit(t.row); if (editing === t.row) setEditing(null) }} className="ml-3 text-gray-500">Reset</button>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e2e8f7] px-5 py-3 text-[13px] text-gray-600">
                <span>Showing {Math.min(rowsShown, listRows.length)} of {listRows.length}{rowSearch.trim() ? " matching" : ""} rows. Totals of all {importedRows.length} rows: money out {money(proof.moneyOut)}, money in {money(proof.moneyIn)}.</span>
                {listRows.length > rowsShown && <button type="button" onClick={() => setRowsShown((n) => n + 200)} className={outlineBtn}>Show 200 more</button>}
              </div>
            </section>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <button type="button" disabled={busy} onClick={() => setStep("map")} className={outlineBtn}>Back</button>
              <div className="flex flex-wrap gap-3">
                <button type="button" disabled={busy} onClick={downloadCleaned} className={outlineBtn}>Download cleaned Excel</button>
                <button type="button" disabled={busy || !canImport || importedRows.length === 0 || needsAck || hasBadEdit} onClick={() => runImport()} className={primaryBtn}>
                  {busy ? "Importing..." : `Import ${importedRows.length} and send to Klara`}
                </button>
              </div>
            </div>
            {needsAck && <p className="mt-2 text-right text-[13px] text-gray-600">Tick the box in the balance check to import anyway.</p>}
          </>
        )}
      </div>

      <ConfirmDialog
        open={dupe !== null}
        title="You already imported this exact file"
        confirmLabel="Import again"
        busy={busy}
        onCancel={() => setDupe(null)}
        onConfirm={() => runImport(true)}
      >
        This file was imported on {dupe}. Importing it again will not double anything: transactions that are already in Tractbook are skipped. A new record is added to Import history.
      </ConfirmDialog>

      <ConfirmDialog open={pdfNote !== null} hideCancel title="That looks like a PDF" confirmLabel="Got it" onCancel={() => setPdfNote(null)} onConfirm={() => setPdfNote(null)}>
        {pdfNote}
      </ConfirmDialog>
    </div>
  )
}
