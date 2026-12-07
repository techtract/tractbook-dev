// Remembers how a bank account's file is laid out, by column heading, so the next file maps itself.
import type { CleanLayout, StatementKind } from "./statementClean"
import type { DateFormat } from "./statementCsv"

export interface SavedMapping {
  v: 1
  kind: StatementKind
  dateFormat: DateFormat
  headers: Partial<Record<"date" | "description" | "out" | "in" | "amount" | "marker" | "balance" | "opening" | "closing" | "reference", string>>
}

const ROLES: { key: keyof SavedMapping["headers"]; col: keyof CleanLayout }[] = [
  { key: "date", col: "dateCol" },
  { key: "description", col: "descCol" },
  { key: "out", col: "outCol" },
  { key: "in", col: "inCol" },
  { key: "amount", col: "amountCol" },
  { key: "marker", col: "markerCol" },
  { key: "balance", col: "balanceCol" },
  { key: "opening", col: "openingCol" },
  { key: "closing", col: "closingCol" },
  { key: "reference", col: "refCol" },
]

const norm = (s: string) => (s ?? "").trim().toLowerCase()

export function toSavedMapping(layout: CleanLayout, grid: string[][]): SavedMapping | null {
  if (layout.headerRow < 0) return null // without headings there is nothing stable to remember
  const head = grid[layout.headerRow] || []
  const headers: SavedMapping["headers"] = {}
  for (const r of ROLES) {
    const idx = layout[r.col] as number
    if (idx >= 0 && (head[idx] ?? "").trim() !== "") headers[r.key] = head[idx].trim()
  }
  return { v: 1, kind: layout.kind, dateFormat: layout.dateFormat, headers }
}

/** Applies a saved mapping to a new file. Returns the layout unchanged when the headings do not match. */
export function applySavedMapping(layout: CleanLayout, grid: string[][], saved: SavedMapping | null | undefined): CleanLayout {
  if (!saved || saved.v !== 1 || layout.headerRow < 0) return layout
  const head = (grid[layout.headerRow] || []).map(norm)
  const next: CleanLayout = { ...layout, outCol: -1, inCol: -1, amountCol: -1, markerCol: -1, balanceCol: -1, openingCol: -1, closingCol: -1, refCol: -1 }
  for (const r of ROLES) {
    const wanted = saved.headers[r.key]
    if (!wanted) continue
    const idx = head.indexOf(norm(wanted))
    if (idx < 0) {
      if (r.key === "date" || r.key === "description") return layout
      continue
    }
    ;(next as unknown as Record<string, number>)[r.col] = idx
  }
  if (next.outCol < 0 && next.inCol < 0 && next.amountCol < 0) return layout
  next.dateFormat = saved.dateFormat
  next.kind = layout.kind
  return next
}
