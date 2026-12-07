// Cleans a bank or credit card statement grid (rows of cells) into transactions Tractbook can import.
//
// Rules this file follows, on purpose:
//  - Plain code, no AI. The same file always gives the same result.
//  - Descriptions are copied exactly as the file has them. Nothing is trimmed, fixed or reworded.
//  - Every row of the file ends up in exactly one place: imported, or set aside with a reason.
//    So  imported + set aside = rows in the file, always.
//  - Money is whole cents, so adding up never drifts.
import { guessDateFormat, parseAmount, parseDate, type DateFormat } from "./statementCsv"

export type StatementKind = "bank" | "card"

export interface CleanLayout {
  headerRow: number // 0-based row of the column headings, -1 when the file has none
  dateCol: number
  descCol: number
  outCol: number // money out (withdrawals, charges). -1 = not used
  inCol: number // money in (deposits, payments). -1 = not used
  amountCol: number // one signed amount column. -1 = not used
  markerCol: number // a Dr/Cr marker next to a single amount column. -1 = not used
  balanceCol: number
  openingCol: number
  closingCol: number
  refCol: number
  dateFormat: DateFormat
  kind: StatementKind
  positiveIsOut: boolean // single amount column where positive numbers are money out
}

export interface CleanTx {
  row: number // 1-based row in the original file
  date: string // YYYY-MM-DD
  description: string // exactly as in the file
  out: number // cents, never negative
  in: number // cents, never negative
  amount: number // signed dollars. positive = money in, negative = money out
  balance: number | null // dollars
  reference: string
}

export type SetAsideKind = "heading" | "info" | "blank" | "balance" | "total" | "look"

export interface SetAside {
  row: number
  kind: SetAsideKind
  reason: string
  text: string // what the file says in that row
  needsLook: boolean // true = a person should decide
  fixableDate: boolean // the date could not be read, but everything else is fine
  candidate?: Omit<CleanTx, "date">
}

export interface Proof {
  status: "passed" | "failed" | "unchecked"
  opening: number | null
  closing: number | null
  moneyIn: number
  moneyOut: number
  expectedClosing: number | null
  message: string
  signsLookFlipped: boolean
  badRows: number[]
}

export interface CleanResult {
  totalRows: number
  transactions: CleanTx[]
  setAside: SetAside[]
  proof: Proof
  from: string | null
  to: string | null
  statedOpening: number | null
  statedClosing: number | null
}

const none = -1

const isBlank = (r: string[]) => r.every((c) => (c ?? "").trim() === "")
const cell = (r: string[], i: number) => (i >= 0 ? r[i] ?? "" : "")
const toCents = (n: number) => Math.round(n * 100)

const OPENING_RE = /(opening|beginning|previous|brought forward|balance forward|balance b\/?f|starting)\b.*balance|balance.*(forward|brought forward|b\/f)|opening bal/i
const CLOSING_RE = /(closing|ending|new|final)\b.*balance|closing bal/i
const STRONG_OPEN_RE = /^\s*(opening|beginning|previous|starting)\s+balance|^\s*balance\s+(forward|brought forward|b\/f)|^\s*open(ed)?\s+account\b/i
const STRONG_CLOSE_RE = /^\s*(closing|ending|new)\s+balance/i
const TOTAL_RE = /^\s*(total|totals|sub-?total|grand total)\b/i

const HEADING_WORDS = [
  /date/i,
  /desc|detail|memo|payee|merchant|narrat|particular|transaction/i,
  /withdraw|debit|credit|deposit|amount|charge|payment|paid|money|\bin\b|\bout\b/i,
  /balance/i,
]

/** Finds the row that holds the column headings. Returns -1 when the file has no heading row. */
export function detectHeaderRow(grid: string[][]): number {
  const limit = Math.min(grid.length, 40)
  for (let i = 0; i < limit; i++) {
    const row = grid[i]
    if (isBlank(row)) continue
    const hits = HEADING_WORDS.filter((re) => row.some((c) => re.test(c ?? ""))).length
    const hasDateHeading = row.some((c) => /date/i.test(c ?? ""))
    const looksLikeData = row.some((c) => parseDate(c ?? "", "mdy") !== null || parseDate(c ?? "", "dmy") !== null)
    if (hasDateHeading && hits >= 2 && !looksLikeData) return i
  }
  return -1
}

/** Best guess at which column is which. The screen lets the person correct any of it. */
export function guessCleanLayout(grid: string[][], kind: StatementKind): CleanLayout {
  const headerRow = detectHeaderRow(grid)
  const head = headerRow >= 0 ? grid[headerRow] : []
  const width = Math.max(...grid.slice(0, 60).map((r) => r.length), 0)
  const find = (re: RegExp, skip: number[] = []) => head.findIndex((h, i) => !skip.includes(i) && re.test((h ?? "").trim()))

  const layout: CleanLayout = {
    headerRow,
    dateCol: 0,
    descCol: 1,
    outCol: none,
    inCol: none,
    amountCol: none,
    markerCol: none,
    balanceCol: none,
    openingCol: none,
    closingCol: none,
    refCol: none,
    dateFormat: "mdy",
    kind,
    positiveIsOut: kind === "card",
  }

  if (headerRow >= 0) {
    const date = find(/date/i)
    if (date >= 0) layout.dateCol = date
    const desc = find(/desc|detail|memo|payee|merchant|narrat|particular|transaction|name/i, [layout.dateCol])
    if (desc >= 0) layout.descCol = desc
    const used = [layout.dateCol, layout.descCol]
    const out = find(/withdraw|debit|paid out|money out|\bout\b|charge|spent|purchase/i, used)
    const inn = find(/deposit|credit|paid in|money in|\bin\b|payment|received/i, [...used, out])
    const bal = find(/balance/i, [...used, out, inn].concat([find(/opening/i), find(/closing/i)]))
    const opening = find(/opening.*balance|balance.*opening/i)
    const closing = find(/closing.*balance|balance.*closing/i)
    const amt = find(/amount/i, [...used, out, inn])
    const marker = find(/^(dr\/?cr|cr\/?dr|debit\/credit|type|d\/c)$/i, used)
    const ref = find(/cheque|check|\bref|reference|number|no\./i, [...used, out, inn, amt, bal])
    if (out >= 0 && inn >= 0) {
      layout.outCol = out
      layout.inCol = inn
    } else if (amt >= 0) {
      layout.amountCol = amt
      layout.markerCol = marker
    } else if (out >= 0) layout.outCol = out
    else if (inn >= 0) layout.inCol = inn
    layout.balanceCol = bal
    layout.openingCol = opening
    layout.closingCol = closing
    layout.refCol = ref
  } else if (width >= 4) {
    // TD EasyWeb layout, no headings: Date, Description, Withdrawals, Deposits, Balance
    layout.outCol = 2
    layout.inCol = 3
    layout.balanceCol = width >= 5 ? 4 : none
  } else {
    layout.amountCol = Math.min(2, Math.max(width - 1, 0))
  }

  const body = grid.slice(headerRow + 1)
  layout.dateFormat = guessDateFormat(body.map((r) => cell(r, layout.dateCol)))
  return layout
}

const rowText = (r: string[]) => r.map((c) => (c ?? "").trim()).filter(Boolean).join(" | ")

function lastNumber(r: string[], preferred: number): number | null {
  if (preferred >= 0) {
    const v = parseAmount(cell(r, preferred))
    if (v !== null) return v
  }
  for (let i = r.length - 1; i >= 0; i--) {
    const v = parseAmount(r[i] ?? "")
    if (v !== null && /\d/.test(r[i] ?? "")) return v
  }
  return null
}

/** Reads every row of the grid. Nothing is dropped: each row is either a transaction or set aside with a reason. */
export function cleanStatement(grid: string[][], layout: CleanLayout): CleanResult {
  const transactions: CleanTx[] = []
  const setAside: SetAside[] = []
  let statedOpening: number | null = null
  let statedClosing: number | null = null
  const hasAmountCols = layout.outCol >= 0 || layout.inCol >= 0 || layout.amountCol >= 0

  for (let i = 0; i < grid.length; i++) {
    const r = grid[i]
    const row = i + 1
    const text = rowText(r)
    const push = (kind: SetAsideKind, reason: string, extra: Partial<SetAside> = {}) =>
      setAside.push({ row, kind, reason, text, needsLook: false, fixableDate: false, ...extra })

    if (isBlank(r)) {
      push("blank", "Blank row")
      continue
    }
    if (i === layout.headerRow) {
      push("heading", "Column headings")
      continue
    }
    if (i < layout.headerRow) {
      // Account details above the headings. A stated opening or closing balance can still help the check.
      if (OPENING_RE.test(text) && statedOpening === null) statedOpening = lastNumber(r, -1)
      if (CLOSING_RE.test(text) && statedClosing === null) statedClosing = lastNumber(r, -1)
      push("info", "Above the column headings")
      continue
    }

    const description = cell(r, layout.descCol)
    const descLabel = description.trim() !== "" ? description : text

    const moneyCells = [layout.outCol, layout.inCol, layout.amountCol].filter((c) => c >= 0).some((c) => cell(r, c).trim() !== "")
    const isOpening = STRONG_OPEN_RE.test(descLabel) || (!moneyCells && OPENING_RE.test(descLabel) && !CLOSING_RE.test(descLabel))
    const isClosing = !isOpening && (STRONG_CLOSE_RE.test(descLabel) || (!moneyCells && CLOSING_RE.test(descLabel)))
    if (isOpening) {
      statedOpening = lastNumber(r, layout.balanceCol)
      push("balance", "Opening balance line")
      continue
    }
    if (isClosing) {
      statedClosing = lastNumber(r, layout.balanceCol)
      push("balance", "Closing balance line")
      continue
    }
    if (TOTAL_RE.test(cell(r, layout.dateCol)) || TOTAL_RE.test(description) || r.some((c, idx) => idx < 2 && TOTAL_RE.test(c ?? ""))) {
      push("total", "Totals row")
      continue
    }
    if (layout.openingCol >= 0 && statedOpening === null) {
      const v = parseAmount(cell(r, layout.openingCol))
      if (v !== null) statedOpening = v
    }
    if (layout.closingCol >= 0) {
      const v = parseAmount(cell(r, layout.closingCol))
      if (v !== null) statedClosing = v
    }

    // Amounts
    let out = 0
    let inn = 0
    let amountProblem: string | null = null
    let hasAmountText = false
    if (layout.outCol >= 0 || layout.inCol >= 0) {
      const outText = cell(r, layout.outCol)
      const inText = cell(r, layout.inCol)
      hasAmountText = outText.trim() !== "" || inText.trim() !== ""
      const o = parseAmount(outText)
      const n = parseAmount(inText)
      if ((outText.trim() !== "" && o === null) || (inText.trim() !== "" && n === null)) amountProblem = "An amount is not a number"
      else if (o === null && n === null) amountProblem = "No amount"
      else {
        out = toCents(Math.abs(o || 0))
        inn = toCents(Math.abs(n || 0))
        if (out > 0 && inn > 0) {
          // A row with both money out and money in nets to one amount, as the bank would show it.
          const net = inn - out
          out = net < 0 ? -net : 0
          inn = net > 0 ? net : 0
        }
      }
    } else if (layout.amountCol >= 0) {
      const t = cell(r, layout.amountCol)
      hasAmountText = t.trim() !== ""
      const v = parseAmount(t)
      if (v === null) amountProblem = t.trim() ? `"${t.trim()}" is not a number` : "No amount"
      else {
        let signed = layout.positiveIsOut ? -v : v
        if (layout.markerCol >= 0) {
          const m = cell(r, layout.markerCol).trim()
          if (/^(dr|d|debit)\b/i.test(m)) signed = -Math.abs(v)
          else if (/^(cr|c|credit)\b/i.test(m)) signed = Math.abs(v)
        }
        out = signed < 0 ? toCents(-signed) : 0
        inn = signed > 0 ? toCents(signed) : 0
      }
    } else {
      amountProblem = "No amount column chosen"
    }

    const balanceText = cell(r, layout.balanceCol)
    const balanceVal = layout.balanceCol >= 0 ? parseAmount(balanceText) : null
    const dateText = cell(r, layout.dateCol)
    const date = parseDate(dateText, layout.dateFormat)
    const candidate = {
      row,
      description,
      out,
      in: inn,
      amount: (inn - out) / 100,
      balance: balanceVal,
      reference: cell(r, layout.refCol),
    }

    if (!date) {
      if (dateText.trim() === "" && !hasAmountText) {
        push("info", "Heading or note, not a transaction")
      } else if (hasAmountText && !amountProblem && description.trim() !== "") {
        push("look", dateText.trim() ? `Date cannot be read: "${dateText.trim()}"` : "No date", { needsLook: true, fixableDate: true, candidate })
      } else if (dateText.trim() === "" || !hasAmountText) {
        push("info", "Not a transaction")
      } else {
        push("look", dateText.trim() ? `Date cannot be read: "${dateText.trim()}"` : "No date", { needsLook: true })
      }
      continue
    }
    if (!hasAmountCols || amountProblem) {
      const noAmountAtAll = !hasAmountText && amountProblem === "No amount"
      push(noAmountAtAll ? "info" : "look", amountProblem || "No amount", { needsLook: !noAmountAtAll })
      continue
    }
    if (description.trim() === "") {
      push("look", "No description", { needsLook: true })
      continue
    }
    if (out === 0 && inn === 0) {
      push("look", "Amount is zero", { needsLook: true })
      continue
    }
    transactions.push({ ...candidate, date })
  }

  const proof = computeProof(transactions, layout.kind, statedOpening, statedClosing)
  const dates = transactions.map((t) => t.date).sort()
  return {
    totalRows: grid.length,
    transactions,
    setAside,
    proof,
    from: dates[0] || null,
    to: dates[dates.length - 1] || null,
    statedOpening,
    statedClosing,
  }
}

/** Proves the totals add up: opening + money in - money out = closing (cards run the other way). */
export function computeProof(txs: CleanTx[], kind: StatementKind, statedOpening: number | null, statedClosing: number | null): Proof {
  let inCents = 0
  let outCents = 0
  for (const t of txs) {
    inCents += t.in
    outCents += t.out
  }
  const base = { moneyIn: inCents / 100, moneyOut: outCents / 100, signsLookFlipped: false, badRows: [] as number[] }
  // On a card the balance is what you owe, so charges (money out) raise it.
  const s = kind === "card" ? -1 : 1
  const balanced: number[] = []
  txs.forEach((t, i) => {
    if (t.balance !== null) balanced.push(i)
  })

  // Needs balances on at least half the rows. Rows without one are bridged by adding up their amounts.
  if (txs.length > 0 && balanced.length >= 2 && balanced.length >= txs.length * 0.5) {
    const n = txs.length
    const bal = (i: number) => toCents(txs[i].balance as number)
    const P: number[] = [0] // P[k] = sum of the first k steps, in cents
    for (const t of txs) P.push(P[P.length - 1] + s * (t.in - t.out))

    const run = (dir: "asc" | "desc", sign: number) => {
      const bad: number[] = []
      let ok = 0
      for (let k = 1; k < balanced.length; k++) {
        const a = balanced[k - 1]
        const b = balanced[k]
        const good = dir === "asc" ? bal(b) === bal(a) + sign * (P[b + 1] - P[a + 1]) : bal(a) === bal(b) + sign * (P[b] - P[a])
        if (good) ok++
        else bad.push(txs[b].row)
      }
      return { ok, bad }
    }
    const asc = run("asc", 1)
    const desc = run("desc", 1)
    const dir = asc.ok >= desc.ok ? "asc" : "desc"
    const best = dir === "asc" ? asc : desc
    const flipped = run(dir, -1)
    const f = balanced[0]
    const l = balanced[balanced.length - 1]
    const openingC = dir === "asc" ? bal(f) - P[f + 1] : bal(l) - (P[n] - P[l])
    const closingC = dir === "asc" ? bal(l) + (P[n] - P[l + 1]) : bal(f) + P[f]
    const opening = openingC / 100
    const closing = closingC / 100
    const expectedC = openingC + P[n]
    const expected = expectedC / 100
    const matchesStated =
      (statedOpening === null || toCents(statedOpening) === openingC) && (statedClosing === null || toCents(statedClosing) === closingC)
    const chainOk = best.bad.length === 0 && expectedC === closingC
    const looksFlipped = !chainOk && flipped.bad.length === 0 && balanced.length > 1
    if (chainOk && matchesStated) {
      return { ...base, status: "passed", opening, closing, expectedClosing: expected, message: "Opening balance plus money in minus money out matches the closing balance in your file." }
    }
    return {
      ...base,
      status: "failed",
      opening,
      closing,
      expectedClosing: expected,
      signsLookFlipped: looksFlipped,
      badRows: best.bad.slice(0, 20),
      message: looksFlipped
        ? "The balance column fits if money in and money out are swapped. Check the Bank or Credit card choice."
        : chainOk
          ? "The balances inside the file add up, but they do not match the opening or closing balance stated in it."
          : "The balance column does not follow the transactions. A row may be missing, changed or set aside.",
    }
  }

  if (statedOpening !== null && statedClosing !== null) {
    const expected = (toCents(statedOpening) + s * (inCents - outCents)) / 100
    const ok = toCents(expected) === toCents(statedClosing)
    return {
      ...base,
      status: ok ? "passed" : "failed",
      opening: statedOpening,
      closing: statedClosing,
      expectedClosing: expected,
      message: ok ? "Opening balance plus money in minus money out matches the closing balance in your file." : "Opening balance plus money in minus money out does not match the closing balance in your file.",
    }
  }

  return {
    ...base,
    status: "unchecked",
    opening: null,
    closing: null,
    expectedClosing: null,
    message: txs.length === 0 ? "Nothing to check yet." : "Your file has no balance column, or it is blank on many rows, so the totals could not be proved. Compare them with your statement.",
  }
}

/** Adds rows the person chose to include after fixing the date, in file order. */
export function withFixedRows(result: CleanResult, fixes: Record<number, string>, kind: StatementKind): { transactions: CleanTx[]; proof: Proof } {
  const extra: CleanTx[] = []
  for (const s of result.setAside) {
    const date = fixes[s.row]
    if (s.fixableDate && s.candidate && date && /^\d{4}-\d{2}-\d{2}$/.test(date) && parseDate(date, "ymd")) extra.push({ ...s.candidate, date })
  }
  if (extra.length === 0) return { transactions: result.transactions, proof: result.proof }
  const merged = [...result.transactions, ...extra].sort((a, b) => a.row - b.row)
  return { transactions: merged, proof: computeProof(merged, kind, result.statedOpening, result.statedClosing) }
}
