// Helpers for the permanent record of each statement import: the original file, its fingerprint, and what was set aside.
import type { CleanResult, CleanTx, Proof } from "./statementClean"

export const STATEMENT_BUCKET = "bank-statements"

export interface ImportBatch {
  id: string
  business_id: string
  bank_account_id: string | null
  account_name: string | null
  imported_by: string
  file_name: string
  sheet_name: string | null
  file_size: number
  file_sha256: string
  storage_path: string
  kind: "bank" | "card"
  total_rows: number
  expected_count: number
  imported_count: number
  skipped_count: number
  set_aside_count: number
  proof: Proof | null
  layout: Record<string, unknown> | null
  reader_source: "klara" | "rules" | null
  reader_confidence: "high" | "medium" | "low" | null
  status: "importing" | "complete"
  created_at: string
  completed_at: string | null
  file_deleted_at: string | null
  file_deleted_by: string | null
  file_delete_reason: string | null
}

export interface SetAsideRow {
  id: string
  source_row: number
  kind: string
  reason: string
  row_text: string
  needs_look: boolean
  added_at?: string | null
}

/** The content type the storage bucket expects, from the file's name. */
export function mimeFor(fileName: string): string {
  const ext = fileName.toLowerCase().split(".").pop() || ""
  if (ext === "xlsx") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  if (ext === "xls") return "application/vnd.ms-excel"
  if (ext === "csv") return "text/csv"
  return "text/plain"
}

/** SHA-256 of the file's exact bytes, as 64 lowercase hex characters. */
export async function sha256Hex(blob: Blob): Promise<string> {
  const buffer: ArrayBuffer =
    typeof blob.arrayBuffer === "function"
      ? await blob.arrayBuffer()
      : await new Promise<ArrayBuffer>((resolve, reject) => {
          const r = new FileReader()
          r.onload = () => resolve(r.result as ArrayBuffer)
          r.onerror = () => reject(r.error)
          r.readAsArrayBuffer(blob)
        })
  // A typed array view works in every runtime, including test environments where the buffer comes from another realm.
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(buffer))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

/** The rows that will NOT be imported, with their reasons. Rows fixed by the person are imported, so they are not listed. */
export function setAsidePayload(result: CleanResult, imported: CleanTx[]) {
  const done = new Set(imported.map((t) => t.row))
  return result.setAside
    .filter((s) => !done.has(s.row))
    .map((s) => ({ row: s.row, kind: s.kind, reason: s.reason, text: s.text === "" ? "(empty)" : s.text, needs_look: s.needsLook }))
}

export function shortHash(hash: string): string {
  return hash.length > 16 ? `${hash.slice(0, 8)}...${hash.slice(-8)}` : hash
}

export function proofLabel(b: Pick<ImportBatch, "proof">): { text: string; tone: "ok" | "bad" | "none" } {
  const s = b.proof?.status
  if (s === "passed") return { text: "Passed", tone: "ok" }
  if (s === "failed") return { text: "Did not match", tone: "bad" }
  return { text: "Not checked", tone: "none" }
}

export interface Totals {
  count: number
  moneyIn: number
  moneyOut: number
  net: number
}

/** Our own totals of the rows we hold. Whole cents, so long lists never drift. */
export function totalsOf(rows: { amount: number | string }[]): Totals {
  let inC = 0
  let outC = 0
  for (const r of rows) {
    const c = Math.round(Number(r.amount) * 100)
    if (!Number.isFinite(c)) continue
    if (c > 0) inC += c
    else outC += -c
  }
  return { count: rows.length, moneyIn: inC / 100, moneyOut: outC / 100, net: (inC - outC) / 100 }
}
