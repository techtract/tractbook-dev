// Reads a bank statement CSV into rows Tractbook can import.
// Money is handled in whole cents so adding up never drifts (0.1 + 0.2 problems).
// Output amounts are signed: positive = money in, negative = money out (same as the bank feed).

export type DateFormat = "ymd" | "mdy" | "dmy"

export interface Layout {
  hasHeader: boolean
  dateCol: number
  descCol: number
  mode: "split" | "signed"
  outCol: number // money-out column (split mode)
  inCol: number // money-in column (split mode)
  amountCol: number // one signed column (signed mode)
  positiveIsOut: boolean // signed mode: positive numbers are money out (some credit cards)
  dateFormat: DateFormat
}

export interface ParsedRow {
  line: number // 1-based line in the file
  date: string // YYYY-MM-DD
  description: string
  amount: number // signed, 2 decimals
}

export interface Problem {
  line: number
  reason: string
}

export interface Summary {
  count: number
  moneyIn: number
  moneyOut: number
  from: string | null
  to: string | null
}

/** Splits CSV text into rows of cells. Handles quotes, "" escapes, CRLF, a BOM, and comma / semicolon / tab files. */
export function parseCsv(input: string, keepBlank = false): string[][] {
  const text = input.replace(/^﻿/, "")
  const firstLine = text.split(/\r?\n/).find((l) => l.trim() !== "") || ""
  const delimiter = [",", ";", "\t"]
    .map((d) => ({ d, n: firstLine.split(d).length }))
    .sort((a, b) => b.n - a.n)[0].d

  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ""
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ""
    } else {
      cell += ch
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return keepBlank ? rows : rows.filter((r) => r.some((c) => c.trim() !== ""))
}

function isRealDate(y: number, m: number, d: number) {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

const pad = (n: number) => String(n).padStart(2, "0")

/** Returns YYYY-MM-DD, or null when the text is not a real date in that format. */
export function parseDate(raw: string, format: DateFormat): string | null {
  const s = raw.trim()
  const ymd = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (ymd) {
    const [y, m, d] = [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])]
    return isRealDate(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null
  }
  const other = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (!other) return null
  const a = Number(other[1])
  const b = Number(other[2])
  const y = Number(other[3])
  const [m, d] = format === "dmy" ? [b, a] : [a, b]
  return isRealDate(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null
}

/** Looks at a whole column of dates to decide between year-first, month-first and day-first. */
export function guessDateFormat(values: string[]): DateFormat {
  for (const raw of values) {
    const s = raw.trim()
    if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(s)) return "ymd"
    const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{4}$/)
    if (m && Number(m[1]) > 12) return "dmy" // a first number above 12 can only be a day
  }
  return "mdy" // TD and most Canadian exports are month first
}

/** "$1,234.56" -> 1234.56, "(12.30)" -> -12.3, "12.30-" -> -12.3. Blank or not a number -> null. */
export function parseAmount(raw: string): number | null {
  let s = raw.trim()
  if (s === "" || s === "-") return null
  let negative = false
  if (/^\(.*\)$/.test(s)) {
    negative = true
    s = s.slice(1, -1)
  }
  if (s.endsWith("-")) {
    negative = true
    s = s.slice(0, -1)
  }
  s = s.replace(/[$\s,]/g, "").replace(/^CAD|^USD/i, "")
  if (s.startsWith("-")) {
    negative = !negative
    s = s.slice(1)
  }
  if (!/^\d*\.?\d+$/.test(s) && !/^\d+\.$/.test(s)) return null
  const n = Math.round(Number(s) * 100) / 100
  return negative ? -n : n
}

const looksLikeDate = (s: string) => parseDate(s, "mdy") !== null || parseDate(s, "dmy") !== null

/** Best guess at which column is which. The screen lets the person correct any of it. */
export function guessLayout(rows: string[][]): Layout {
  const first = rows[0] || []
  const hasHeader = first.length > 0 && !looksLikeDate(first[0] || "") && !first.some((c) => looksLikeDate(c))
  const width = Math.max(...rows.slice(0, 20).map((r) => r.length), 0)
  const body = rows.slice(hasHeader ? 1 : 0)

  const base: Layout = {
    hasHeader,
    dateCol: 0,
    descCol: 1,
    mode: "signed",
    outCol: 2,
    inCol: 3,
    amountCol: 2,
    positiveIsOut: false,
    dateFormat: "mdy",
  }

  if (hasHeader) {
    const find = (re: RegExp) => first.findIndex((h) => re.test(h.trim()))
    const date = find(/date/i)
    const desc = find(/desc|detail|memo|payee|merchant|narrat|particular|name/i)
    const out = find(/withdraw|debit|paid out|money out|\bout\b/i)
    const inn = find(/deposit|credit|paid in|money in|\bin\b/i)
    const amt = find(/amount/i)
    if (date >= 0) base.dateCol = date
    if (desc >= 0) base.descCol = desc
    if (out >= 0 && inn >= 0) {
      base.mode = "split"
      base.outCol = out
      base.inCol = inn
    } else if (amt >= 0) {
      base.mode = "signed"
      base.amountCol = amt
    }
  } else if (width >= 4) {
    // TD EasyWeb layout, no header: Date, Description, Withdrawals, Deposits, Balance
    base.mode = "split"
  } else {
    base.mode = "signed"
    base.amountCol = Math.min(2, Math.max(width - 1, 0))
  }

  base.dateFormat = guessDateFormat(body.map((r) => r[base.dateCol] || ""))
  return base
}

/** Applies the chosen layout to every row. Rows that cannot be read are listed as problems, not guessed. */
export function buildRows(rows: string[][], layout: Layout): { rows: ParsedRow[]; problems: Problem[]; summary: Summary } {
  const out: ParsedRow[] = []
  const problems: Problem[] = []
  const start = layout.hasHeader ? 1 : 0

  for (let i = start; i < rows.length; i++) {
    const r = rows[i]
    const line = i + 1
    const dateText = (r[layout.dateCol] || "").trim()
    const description = (r[layout.descCol] || "").replace(/\s+/g, " ").trim()

    const date = parseDate(dateText, layout.dateFormat)
    if (!date) {
      problems.push({ line, reason: dateText ? `Could not read the date "${dateText}"` : "No date" })
      continue
    }
    if (!description) {
      problems.push({ line, reason: "No description" })
      continue
    }

    let amount: number | null = null
    if (layout.mode === "split") {
      const outText = r[layout.outCol] || ""
      const inText = r[layout.inCol] || ""
      const o = parseAmount(outText)
      const n = parseAmount(inText)
      if ((outText.trim() !== "" && o === null) || (inText.trim() !== "" && n === null)) {
        problems.push({ line, reason: "An amount is not a number" })
        continue
      }
      if (o === null && n === null) {
        problems.push({ line, reason: "No amount" })
        continue
      }
      amount = Math.round((Math.abs(n || 0) - Math.abs(o || 0)) * 100) / 100
    } else {
      const text = r[layout.amountCol] || ""
      const v = parseAmount(text)
      if (v === null) {
        problems.push({ line, reason: text.trim() ? `"${text.trim()}" is not a number` : "No amount" })
        continue
      }
      amount = layout.positiveIsOut ? -v : v
    }
    if (amount === 0) {
      problems.push({ line, reason: "Amount is zero" })
      continue
    }
    out.push({ line, date, description, amount })
  }

  let moneyIn = 0
  let moneyOut = 0
  for (const r of out) {
    const cents = Math.round(r.amount * 100)
    if (cents > 0) moneyIn += cents
    else moneyOut += -cents
  }
  const dates = out.map((r) => r.date).sort()
  return {
    rows: out,
    problems,
    summary: {
      count: out.length,
      moneyIn: moneyIn / 100,
      moneyOut: moneyOut / 100,
      from: dates[0] || null,
      to: dates[dates.length - 1] || null,
    },
  }
}
