// Small helpers shared by the Estimates and Invoices lists: date ranges, print and CSV export.
// No database access in here, it only works on rows that are already on screen.

export type DateRange = "all" | "month" | "30d" | "year" | "custom"

/** Both ends are YYYY-MM-DD and included. An empty end means "no limit". */
export type CustomDates = { from: string; to: string }

export const DATE_RANGES: { value: DateRange; label: string }[] = [
  { value: "all", label: "All time" },
  { value: "month", label: "This month" },
  { value: "30d", label: "Last 30 days" },
  { value: "year", label: "This year" },
  { value: "custom", label: "Custom dates" },
]

const pad = (n: number) => String(n).padStart(2, "0")
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** dateStr is a YYYY-MM-DD string (as stored). Compares as text, so time zones cannot shift it. */
export function inDateRange(dateStr: string | null, range: DateRange, today: Date = new Date(), custom: CustomDates = { from: "", to: "" }): boolean {
  if (range === "all") return true
  if (!dateStr) return false
  const day = dateStr.slice(0, 10)
  if (range === "custom") return (!custom.from || day >= custom.from) && (!custom.to || day <= custom.to)
  if (range === "month") return day.startsWith(`${today.getFullYear()}-${pad(today.getMonth() + 1)}`)
  if (range === "year") return day.startsWith(`${today.getFullYear()}-`)
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30)
  return day >= ymd(from) && day <= ymd(today)
}

export type SortKey = "added" | "date" | "number" | "customer" | "amount"
export type Sort = { key: SortKey; dir: "asc" | "desc" }

export const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: "added:desc", label: "Latest created" },
  { value: "date:desc", label: "Date: newest first" },
  { value: "date:asc", label: "Date: oldest first" },
  { value: "number:asc", label: "Number: ascending" },
  { value: "number:desc", label: "Number: descending" },
  { value: "customer:asc", label: "Customer: A to Z" },
  { value: "customer:desc", label: "Customer: Z to A" },
  { value: "amount:desc", label: "Amount: high to low" },
  { value: "amount:asc", label: "Amount: low to high" },
]

/** Clicking a column heading: first click picks the usual direction, the next one reverses it. */
export function nextSort(current: Sort, key: SortKey): Sort {
  if (current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" }
  return { key, dir: key === "date" || key === "amount" ? "desc" : "asc" }
}

/** Returns a new array. "added" keeps the order the rows were loaded in (latest created first). */
export function sortRows<T>(
  rows: T[],
  sort: Sort,
  get: { date: (r: T) => string | null; number: (r: T) => string; customer: (r: T) => string; amount: (r: T) => number }
): T[] {
  const { key, dir } = sort
  if (key === "added") return dir === "desc" ? [...rows] : [...rows].reverse()
  const sign = dir === "asc" ? 1 : -1
  return [...rows].sort((a, b) => {
    if (key === "amount") return sign * (get.amount(a) - get.amount(b))
    const x = get[key](a) || ""
    const y = get[key](b) || ""
    return sign * x.localeCompare(y, "en", { numeric: true, sensitivity: "base" })
  })
}

export const money = (n: number) =>
  `$${n.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** Opens a clean printable page with the rows and starts the print dialog. Returns false if the browser blocked the window. */
export function printTable(
  title: string,
  subtitle: string,
  headers: string[],
  rows: string[][],
  rightAlign: number[] = []
): boolean {
  const w = window.open("", "_blank")
  if (!w) return false
  const th = headers
    .map((h, i) => `<th style="text-align:${rightAlign.includes(i) ? "right" : "left"}">${escapeHtml(h)}</th>`)
    .join("")
  const body = rows
    .map(
      (r) =>
        `<tr>${r
          .map((c, i) => `<td style="text-align:${rightAlign.includes(i) ? "right" : "left"}">${escapeHtml(c)}</td>`)
          .join("")}</tr>`
    )
    .join("")
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:32px}
  h1{font-size:20px;margin:0 0 4px}
  p{font-size:12px;color:#555;margin:0 0 18px}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th{border-bottom:2px solid #111;padding:6px 8px;font-size:11px;text-transform:uppercase;letter-spacing:.04em}
  td{border-bottom:1px solid #ddd;padding:6px 8px}
  @media print{body{margin:12mm}}
</style></head><body>
<h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p>
<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>
</body></html>`)
  w.document.close()
  w.focus()
  setTimeout(() => w.print(), 250)
  return true
}

function csvCell(s: string): string {
  // A leading = + - @ can be run as a formula when the file is opened in Excel, so we defuse it.
  const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function downloadCsv(filename: string, headers: string[], rows: string[][]) {
  const text = [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")
  const blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
