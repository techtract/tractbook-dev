// Reads an uploaded statement (CSV or Excel) into a plain grid of text cells.
// Nothing is cleaned or reworded here. Blank rows are kept so row numbers match the original file.
import readXlsxFile from "read-excel-file/universal-single-thread"
import { parseCsv } from "./statementCsv"

export const MAX_STATEMENT_BYTES = 10 * 1024 * 1024
export const MAX_STATEMENT_ROWS = 10000

export type FileProblem = "pdf" | "old-excel" | "too-big" | "empty" | "unknown"

export class StatementFileError extends Error {
  kind: FileProblem
  constructor(kind: FileProblem, message: string) {
    super(message)
    this.kind = kind
  }
}

const pad = (n: number) => String(n).padStart(2, "0")

function cellText(v: unknown): string {
  if (v === null || v === undefined) return ""
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`
  return String(v)
}

export interface StatementSheet {
  name: string
  grid: string[][]
}

function tidy(grid: string[][]): string[][] {
  while (grid.length > 0 && grid[grid.length - 1].every((c) => c.trim() === "")) grid.pop() // trailing blanks only
  return grid
}

/** Reads every sheet of an Excel file (or the one sheet of a CSV). A workbook often holds a Summary tab next to the real statement. */
export async function readStatementSheets(file: File): Promise<StatementSheet[]> {
  const name = file.name.toLowerCase()
  if (name.endsWith(".pdf") || file.type === "application/pdf") {
    throw new StatementFileError("pdf", "PDF files cannot be read reliably. Download the CSV or Excel version from your online banking, or convert the PDF to Excel first.")
  }
  if (name.endsWith(".xls")) {
    throw new StatementFileError("old-excel", "That is an older Excel format (.xls). Open it in Excel, choose Save As, pick Excel Workbook (.xlsx) or CSV, then upload that.")
  }
  if (file.size > MAX_STATEMENT_BYTES) {
    throw new StatementFileError("too-big", "That file is larger than 10 MB. Export a shorter date range.")
  }

  let sheets: StatementSheet[]
  if (name.endsWith(".xlsx")) {
    let all: { sheet: string; data: unknown[][] }[]
    try {
      all = (await readXlsxFile(file)) as { sheet: string; data: unknown[][] }[]
    } catch {
      throw new StatementFileError("unknown", "We could not open that Excel file. Try saving it again as .xlsx or CSV.")
    }
    sheets = all.map((s) => ({ name: s.sheet, grid: tidy(s.data.map((r) => r.map(cellText))) }))
  } else if (name.endsWith(".csv") || name.endsWith(".txt") || file.type.startsWith("text/")) {
    sheets = [{ name: "CSV", grid: tidy(parseCsv(await file.text(), true)) }]
  } else {
    throw new StatementFileError("unknown", "Upload an Excel (.xlsx) or CSV file.")
  }

  sheets = sheets.filter((s) => s.grid.length > 0)
  if (sheets.length === 0) throw new StatementFileError("empty", "That file has no rows.")
  for (const s of sheets) {
    if (s.grid.length > MAX_STATEMENT_ROWS) {
      throw new StatementFileError("too-big", `The sheet "${s.name}" has more than ${MAX_STATEMENT_ROWS.toLocaleString()} rows. Import one month or quarter at a time.`)
    }
  }
  return sheets
}

/** The first sheet, for callers that only want one grid. */
export async function readStatementFile(file: File): Promise<string[][]> {
  return (await readStatementSheets(file))[0].grid
}
