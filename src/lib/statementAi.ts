// Klara's structure step. The AI is only asked WHERE things are in the file (which row holds the headings, which
// column is the date, and so on). Everything after that is the same plain code as before, so amounts and
// descriptions are never typed or changed by AI, and the answer is checked here before it is used.
import { cleanStatement, guessCleanLayout, type CleanLayout, type StatementKind } from "./statementClean"
import { guessDateFormat } from "./statementCsv"

const HEAD_ROWS = 40
const TAIL_ROWS = 20
const MAX_COLS = 30
const MAX_CELL = 60

export interface SampleRow {
  n: number // 1-based row number in the file
  cells: string[]
}

export type AiConfidence = "high" | "medium" | "low"

export interface AiStructure {
  headerRow: number // 0-based, -1 = no headings
  dateCol: number
  descCol: number
  outCol: number
  inCol: number
  amountCol: number
  markerCol: number
  balanceCol: number
  refCol: number
  positiveIsOut: boolean | null
  confidence: AiConfidence
  note: string
}

/** Hides long account and card numbers and email addresses before anything leaves the browser. */
export function maskCell(value: string): string {
  let t = (value ?? "").replace(/\s+/g, " ").trim()
  t = t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
  t = t.replace(/\b(?:\d{4}[ -]){3}(\d{4})\b/g, "**** **** **** $1")
  t = t.replace(/(?<![\d.,])\d{9,}(?![\d]*[.,]\d)/g, (m) => `****${m.slice(-4)}`)
  return t.length > MAX_CELL ? t.slice(0, MAX_CELL) : t
}

/** The first and last rows of a sheet, masked. Enough to see the headings, the first transactions and any footer. */
export function buildSample(grid: string[][]): { rows: SampleRow[]; totalRows: number } {
  const total = grid.length
  const keep = new Set<number>()
  for (let i = 0; i < Math.min(HEAD_ROWS, total); i++) keep.add(i)
  for (let i = Math.max(0, total - TAIL_ROWS); i < total; i++) keep.add(i)
  const rows = [...keep]
    .sort((a, b) => a - b)
    .map((i) => ({ n: i + 1, cells: (grid[i] || []).slice(0, MAX_COLS).map(maskCell) }))
  return { rows, totalRows: total }
}

const asCol = (v: unknown, width: number): number | null => {
  if (v === null || v === undefined) return -1
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > width) return null
  return v - 1
}

/** Checks the model's answer. Returns null for anything that does not make sense, so we fall back to the rules. */
export function validateStructure(raw: unknown, grid: string[][]): AiStructure | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const cols = (r.columns && typeof r.columns === "object" ? r.columns : null) as Record<string, unknown> | null
  if (!cols) return null
  const width = Math.max(...grid.slice(0, 80).map((row) => row.length), 0)
  if (width === 0) return null

  let headerRow = -1
  if (r.header_row !== null && r.header_row !== undefined) {
    if (typeof r.header_row !== "number" || !Number.isInteger(r.header_row) || r.header_row < 1 || r.header_row > grid.length) return null
    headerRow = r.header_row - 1
  }

  const pick = (k: string) => asCol(cols[k], width)
  const date = pick("date")
  const desc = pick("description")
  const out = pick("money_out")
  const inn = pick("money_in")
  const amount = pick("amount")
  const marker = pick("direction_marker")
  const balance = pick("balance")
  const ref = pick("reference")
  if ([date, desc, out, inn, amount, marker, balance, ref].some((c) => c === null)) return null
  const s = { date: date!, desc: desc!, out: out!, inn: inn!, amount: amount!, marker: marker!, balance: balance!, ref: ref! }
  if (s.date < 0 || s.desc < 0) return null
  const hasMoney = s.out >= 0 || s.inn >= 0 || s.amount >= 0
  if (!hasMoney) return null
  if (s.amount >= 0 && (s.out >= 0 || s.inn >= 0)) return null // a single amount column OR a pair, not both
  if (s.marker >= 0 && s.amount < 0) return null

  const used = Object.values(s).filter((c) => c >= 0)
  if (new Set(used).size !== used.length) return null // one column, one role

  const conf = r.confidence === "high" || r.confidence === "medium" || r.confidence === "low" ? r.confidence : "low"
  const note = typeof r.note === "string" ? r.note.slice(0, 200) : ""
  return {
    headerRow,
    dateCol: s.date,
    descCol: s.desc,
    outCol: s.out,
    inCol: s.inn,
    amountCol: s.amount,
    markerCol: s.marker,
    balanceCol: s.balance,
    refCol: s.ref,
    positiveIsOut: typeof r.positive_is_out === "boolean" ? r.positive_is_out : null,
    confidence: conf,
    note,
  }
}

/** Turns Klara's answer into a layout the cleaner understands. */
export function layoutFromStructure(grid: string[][], kind: StatementKind, ai: AiStructure): CleanLayout {
  const base = guessCleanLayout(grid, kind)
  const sameHeader = base.headerRow === ai.headerRow
  const layout: CleanLayout = {
    ...base,
    headerRow: ai.headerRow,
    dateCol: ai.dateCol,
    descCol: ai.descCol,
    outCol: ai.outCol,
    inCol: ai.inCol,
    amountCol: ai.amountCol,
    markerCol: ai.markerCol,
    balanceCol: ai.balanceCol,
    refCol: ai.refCol,
    openingCol: sameHeader ? base.openingCol : -1,
    closingCol: sameHeader ? base.closingCol : -1,
    positiveIsOut: ai.amountCol >= 0 ? (ai.positiveIsOut ?? kind === "card") : kind === "card",
  }
  layout.dateFormat = guessDateFormat(grid.slice(ai.headerRow + 1).map((row) => row[ai.dateCol] ?? ""))
  return layout
}

export interface StructureChoice {
  layout: CleanLayout
  source: "klara" | "rules"
  confidence: AiConfidence | null
  note: string
}

/**
 * Picks between Klara's layout and the standard rules. Klara's is used only when the cleaner can read at least as
 * many transactions with it as with the rules, so a wrong answer can never make an import worse.
 */
export function chooseStructure(grid: string[][], kind: StatementKind, ai: AiStructure | null): StructureChoice {
  const rules = guessCleanLayout(grid, kind)
  if (!ai) return { layout: rules, source: "rules", confidence: null, note: "" }
  const klara = layoutFromStructure(grid, kind, ai)
  const ruleFound = cleanStatement(grid, rules).transactions.length
  const klaraFound = cleanStatement(grid, klara).transactions.length
  if (klaraFound === 0 || klaraFound < ruleFound) {
    return { layout: rules, source: "rules", confidence: null, note: "Klara's reading found fewer rows than our standard matching, so we used the standard matching." }
  }
  return { layout: klara, source: "klara", confidence: ai.confidence, note: ai.note }
}

type Invoke = (name: string, options: { body: unknown }) => Promise<{ data: unknown; error: unknown }>

/** Asks the backend. Any problem (offline, slow, bad answer, not allowed) returns null and the rules are used. */
export async function requestStructure(
  invoke: Invoke | undefined,
  args: { businessId: string; sheetName: string; kind: StatementKind; grid: string[][] },
  timeoutMs = 15000
): Promise<AiStructure | null> {
  if (!invoke || args.grid.length === 0) return null
  try {
    const sample = buildSample(args.grid)
    const call = invoke("ai-statement-structure", {
      body: { business_id: args.businessId, sheet_name: args.sheetName, kind: args.kind, total_rows: sample.totalRows, rows: sample.rows },
    })
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs))
    const res = await Promise.race([call, timeout])
    if (!res || res.error) return null
    const data = res.data as { structure?: unknown } | null
    return validateStructure(data?.structure, args.grid)
  } catch {
    return null
  }
}
