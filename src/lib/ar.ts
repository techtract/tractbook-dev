// AR agent rules. The edge function supabase/functions/ar-agent/index.ts mirrors these. Change both together.

export type ReminderStage = "upcoming" | "gentle" | "firm" | "final"

export const UPCOMING_DAYS = 3 // remind this many days before the due date
export const COOLDOWN_DAYS = 7 // never nudge the same invoice more than once a week

/** Which reminder an invoice needs, from days until due (negative = overdue). null = none yet. */
export function stageFor(daysUntilDue: number): ReminderStage | null {
  if (daysUntilDue > UPCOMING_DAYS) return null
  if (daysUntilDue >= 0) return "upcoming"
  const late = -daysUntilDue
  if (late < 7) return "gentle"
  if (late < 30) return "firm"
  return "final"
}

export function reminderText(opts: {
  stage: ReminderStage
  customer: string
  business: string
  number: string
  balance: string
  dueDate: string
  daysLate: number
}) {
  const { stage, customer, business, number, balance, dueDate, daysLate } = opts
  const hi = `Hi ${customer || "there"},`
  const sign = `Thank you,\n${business}`
  const facts = `Invoice ${number} for ${balance} (due ${dueDate})`
  switch (stage) {
    case "upcoming":
      return {
        subject: `Friendly reminder: invoice ${number} is due soon`,
        body: `${hi}\n\nA quick heads-up that ${facts} is coming due. You can view and pay it from the link below.\n\n${sign}`,
      }
    case "gentle":
      return {
        subject: `Invoice ${number} is now past due`,
        body: `${hi}\n\n${facts} is now ${daysLate} day${daysLate === 1 ? "" : "s"} past due. If you have already paid, thank you, please ignore this. If not, you can pay from the link below.\n\n${sign}`,
      }
    case "firm":
      return {
        subject: `Overdue: invoice ${number} (${daysLate} days)`,
        body: `${hi}\n\n${facts} is ${daysLate} days overdue and we have not yet received payment. Please pay it as soon as you can, or reply to let us know when to expect it.\n\n${sign}`,
      }
    default:
      return {
        subject: `Final notice: invoice ${number} is ${daysLate} days overdue`,
        body: `${hi}\n\n${facts} is ${daysLate} days overdue. Please pay now, or reply today so we can agree on a plan. We would like to resolve this without further steps.\n\n${sign}`,
      }
  }
}

const words = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !["inc", "ltd", "llc", "corp", "the", "and"].includes(w))

/**
 * How sure are we that a bank deposit pays an invoice? Returns null when it cannot be this invoice.
 * Exact amount + name or invoice number = High. Exact amount alone, or name with a part payment = Low.
 */
export function matchConfidence(opts: {
  depositCents: number
  balanceCents: number
  depositText: string
  customerName: string
  invoiceNumber: string
}): { confidence: number; reason: string } | null {
  const { depositCents, balanceCents, depositText, customerName, invoiceNumber } = opts
  if (depositCents <= 0 || balanceCents <= 0 || depositCents > balanceCents) return null
  const text = depositText.toLowerCase()
  const exact = depositCents === balanceCents
  const numberHit = !!invoiceNumber && text.replace(/\s/g, "").includes(invoiceNumber.toLowerCase().replace(/\s/g, ""))
  const nameWords = words(customerName)
  const depWords = new Set(words(depositText))
  const nameHit = nameWords.length > 0 && nameWords.filter((w) => depWords.has(w)).length >= Math.min(2, nameWords.length)

  if (exact && numberHit) return { confidence: 0.99, reason: "Exact amount and the invoice number is in the deposit" }
  if (exact && nameHit) return { confidence: 0.96, reason: "Exact amount and the customer's name is in the deposit" }
  if (numberHit) return { confidence: 0.8, reason: "Invoice number is in the deposit, amount is a part payment" }
  if (exact) return { confidence: 0.6, reason: "Exact amount, but nothing in the deposit names the customer" }
  if (nameHit) return { confidence: 0.55, reason: "Customer's name is in the deposit, amount is a part payment" }
  return null
}
