// Builds the cleaned Excel workbook: Summary, Transactions, Not imported, Original.
import writeXlsxFile from "write-excel-file/universal-single-thread"
import type { CleanResult, CleanTx } from "./statementClean"

type Row = ({ value: string | number; fontWeight?: "bold"; type?: typeof Number; format?: string } | null)[]

const head = (v: string) => ({ value: v, fontWeight: "bold" as const })
const txt = (v: string) => ({ value: v })
const num = (v: number) => ({ value: v, type: Number, format: "#,##0.00" })

export interface WorkbookMeta {
  fileName: string
  accountName: string
  kindLabel: string
}

export function cleanedFileName(original: string): string {
  const base = original.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9 _-]/g, "").trim() || "statement"
  return `${base} cleaned.xlsx`
}

export async function buildCleanedWorkbook(
  result: CleanResult,
  transactions: CleanTx[],
  grid: string[][],
  meta: WorkbookMeta
): Promise<Blob> {
  const setAsideCount = result.totalRows - transactions.length
  const p = result.proof
  const summary: Row[] = [
    [head("Cleaned statement"), null],
    [txt("Original file"), txt(meta.fileName)],
    [txt("Account"), txt(meta.accountName)],
    [txt("Statement type"), txt(meta.kindLabel)],
    [txt("Rows in your file"), num(result.totalRows)],
    [txt("Imported as transactions"), num(transactions.length)],
    [txt("Set aside (see Not imported)"), num(setAsideCount)],
    [txt("Money in"), num(p.moneyIn)],
    [txt("Money out"), num(p.moneyOut)],
    [txt("Opening balance"), p.opening === null ? txt("Not available") : num(p.opening)],
    [txt("Closing balance"), p.closing === null ? txt("Not available") : num(p.closing)],
    [txt("Balance check"), txt(p.status === "passed" ? "Passed" : p.status === "failed" ? "Did not match" : "Not checked")],
    [txt("Note"), txt(p.message)],
    [txt("About this file"), txt("Descriptions are copied exactly as they appear in your original file. The Original sheet is untouched.")],
  ]
  const tx: Row[] = [
    [head("Date"), head("Description"), head("Money out"), head("Money in"), head("Balance"), head("Original row"), head("Reference")],
    ...transactions.map(
      (t): Row => [
        txt(t.date),
        txt(t.description),
        t.out > 0 ? num(t.out / 100) : null,
        t.in > 0 ? num(t.in / 100) : null,
        t.balance === null ? null : num(t.balance),
        num(t.row),
        t.reference ? txt(t.reference) : null,
      ]
    ),
  ]
  const imported = new Set(transactions.map((t) => t.row))
  const notImported: Row[] = [
    [head("Original row"), head("Why it was set aside"), head("What your file says")],
    ...result.setAside.filter((s) => !imported.has(s.row)).map((s): Row => [num(s.row), txt(s.reason), txt(s.text === "" ? "(empty)" : s.text)]),
  ]
  const width = Math.max(...grid.map((r) => r.length), 1)
  const original: Row[] = grid.map((r) => Array.from({ length: width }, (_, i) => (r[i] ?? "") === "" ? null : txt(r[i])))

  const widths = (...w: number[]) => w.map((width) => ({ width }))
  const file = writeXlsxFile([
    { sheet: "Summary", data: summary, columns: widths(30, 70) },
    { sheet: "Transactions", data: tx, columns: widths(12, 50, 14, 14, 14, 14, 18), stickyRowsCount: 1 },
    { sheet: "Not imported", data: notImported, columns: widths(14, 40, 80), stickyRowsCount: 1 },
    { sheet: "Original", data: original },
  ] as never)
  return file.toBlob()
}
